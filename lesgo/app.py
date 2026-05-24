from flask import Flask, render_template, request, jsonify, send_file, redirect, url_for, send_from_directory
from flask_cors import CORS
from gtts import gTTS
import threading, time, pygame, os, datetime
import uuid
import re
import qrcode
import io
import queue  # 🟢 Mengelola antrean panggilan audio tanpa konflik linting
import socket # 🟢 Ditambahkan untuk mendeteksi IP lokal secara dinamis

# Flask mengenali folder 'sources' untuk aset CSS/JS eksternal
app = Flask(__name__, static_folder='sources', static_url_path='/sources')
CORS(app)

# --- State Management ---
state = {
    "belum_bayar": [], 
    "antrian": [],
    "selesai": [],
    "nomor_urut_global": 1,
    "suara_sedang_jalan": False,
    "last_notify_time": 0,
    # 🟢 Menyediakan struktur track data panggilan lengkap dengan kode nota kustom
    "data_panggilan": {"panggil_id": "0", "panggil_item": "", "panggil_nota_code": "", "updated_at": 0},
    # 🛒 Tempat penyimpanan database live stok bahan baku kue/minuman
    "stok_bahan": {
        "Air Putih": 50, "Kopi Aren": 30, "Kopi Susu": 30, "Matcha Latte": 25,
        "Blue Lagoon": 25, "Kentang Goreng": 20, "Roti Bakar": 20,
        "Mie Goreng": 40, "Nasi Goreng": 40
    }
}

# --- Audio Initialization & Queue Engine ---
speech_queue = queue.Queue()
terakhir_diantrekan_text = "" # 🟢 Pencegah duplikat suara untuk request beruntun dalam waktu bersamaan

try:
    pygame.mixer.pre_init(44100, -16, 2, 512)
    pygame.mixer.init()
except Exception as e:
    print(f"Peringatan Audio: Mixer tidak bisa inisialisasi ({e})")


def _voice_worker():
    global terakhir_diantrekan_text
    while True:
        text = speech_queue.get()
        state["suara_sedang_jalan"] = True
        state["last_notify_time"] = time.time()
        
        fname = f"notif_{uuid.uuid4().hex[:8]}.mp3"
        try:
            tts = gTTS(text=text, lang='id')
            tts.save(fname)
            pygame.mixer.music.load(fname)
            pygame.mixer.music.play()
            
            while pygame.mixer.music.get_busy(): 
                time.sleep(0.1)
                
            pygame.mixer.music.unload()
        except Exception as e:
            print(f"Error Audio: {e}")
        finally:
            if os.path.exists(fname):
                try: 
                    os.remove(fname)
                except: 
                    pass
            state["suara_sedang_jalan"] = False
            terakhir_diantrekan_text = "" # Reset pengunci setelah suara selesai diputar
            speech_queue.task_done()
            time.sleep(0.4)


threading.Thread(target=_voice_worker, daemon=True).start()


def notify(text):
    global terakhir_diantrekan_text
    # 🟢 Filter Duplikat: Jika teks panggilannya persis sama dengan yang sedang berjalan/antre, abaikan!
    if text == terakhir_diantrekan_text:
        return False
    terakhir_diantrekan_text = text
    speech_queue.put(text)
    return True


# --- Helper Logic: Memisahkan Karakter Kode Nota untuk AI ---
def format_kode_untuk_suara(custom_id):
    """
    Mengubah kode mentah seperti '#W001' menjadi string ejaan terpisah agar gTTS fasih mengejanya:
    Contoh: '#W001' -> 'W, 0, 0, 1'
    """
    clean_code = custom_id.replace("#", "").strip()
    spelled_out = ", ".join(list(clean_code))
    return spelled_out


# --- Helper Logic: Sinkronisasi Estimasi ---
def hitung_estimasi_backend(item_summary):
    if not item_summary:
        return 0

    keyword_makanan = ['mie', 'nasi', 'kentang', 'roti', 'goreng', 'bakar', 'snack', 'ayam']
    keyword_minuman = ['kopi', 'teh', 'tea', 'jus', 'juice', 'matcha', 'latte', 'susu', 'aren', 'ice', 'chocho', 'air', 'putih']

    total_qty_makanan = 0
    total_qty_minuman = 0
    total_qty_lainnya = 0

    komponen_menu = str(item_summary).lower().split(',')
    
    for menu in komponen_menu:
        menu = menu.strip()
        if not menu:
            continue
            
        angka_terdeteksi = re.findall(r'\d+', menu)
        if angka_terdeteksi:
            qty = int(angka_terdeteksi[0])
        else:
            qty = 1
            
        if any(keyword in menu for keyword in keyword_makanan):
            total_qty_makanan += qty
        elif any(keyword in menu for keyword in keyword_minuman):
            total_qty_minuman += qty
        else:
            total_qty_lainnya += qty

    menit_makanan = total_qty_makanan * 6
    menit_minuman = total_qty_minuman * 3
    menit_lainnya = total_qty_lainnya * 4

    total_estimasi_detik = (menit_makanan + menit_minuman + menit_lainnya) * 60
    return total_estimasi_detik


# --- Helper Logic Tambahan: Hitung Total Harga Otomatis ---
def hitung_harga_backend(item_summary):
    if not item_summary:
        return 0

    daftar_harga = {
        'aren': 15000,    
        'kopi': 15000,    
        'mie': 12000,     
        'nasi': 15000,    
        'teh': 5000,      
        'tea': 5000,
        'matcha': 18000,
        'latte': 18000,
        'susu': 10000,
        'kentang': 10000, 
        'roti': 10000     
    }
    harga_default = 15000 

    total_harga_hitung = 0
    komponen_menu = str(item_summary).lower().split(',')
    
    for menu in komponen_menu:
        menu = menu.strip()
        if not menu:
            continue
            
        angka_terdeteksi = re.findall(r'\d+', menu)
        qty = int(angka_terdeteksi[0]) if angka_terdeteksi else 1
        
        harga_per_item = harga_default
        for keyword, harga in daftar_harga.items():
            if keyword in menu:
                harga_per_item = harga
                break
                
        total_harga_hitung += (qty * harga_per_item)

    return total_harga_hitung


# --- Routes ---

@app.route('/')
def index(): 
    return render_template('index.html')


@app.route('/static/img/<path:filename>')
def custom_static(filename):
    return send_from_directory('static/img', filename)


@app.route('/admin')
def admin_page():
    return render_template('admin.html')


@app.route('/get_orders')  
@app.route('/monitor')
def monitor():
    # 🟢 SINKRONISASI DATA: Ubah struktur dict server menjadi array object agar klop dengan JavaScript admin/client
    list_stok_format_js = [{"nama": k, "jumlah": v} for k, v in state["stok_bahan"].items()]
    
    return jsonify({
        "belum_bayar": state["belum_bayar"],
        "antrian": state["antrian"], 
        "selesai": state["selesai"],
        "stok_bahan": list_stok_format_js  # 🟢 Disinkronkan dalam bentuk format list data terstruktur
    })


@app.route('/cek_panggilan')
@app.route('/get_call')
def cek_panggilan():
    return jsonify(state["data_panggilan"])


# 🟢 ROUTE: Menambahkan jenis bahan baru / memperbarui stok awal dari dashboard admin admin.html
@app.route('/tambah_bahan', methods=['POST'])
def tambah_bahan():
    try:
        data = request.json
        if not data or 'nama' not in data:
            return jsonify({"status": "error", "message": "Payload nama bahan kosong"}), 400
            
        nama_baru = data['nama'].strip()
        jumlah_awal = int(data.get('jumlah', 10)) # Ambil value kuantitas dari SweetAlert2 modal
        
        if not nama_baru:
             return jsonify({"status": "error", "message": "Nama bahan tidak boleh kosong"}), 400
        
        if "stok_bahan" not in state:
            state["stok_bahan"] = {}
            
        # Simpan ke state backend server
        state["stok_bahan"][nama_baru] = jumlah_awal
        
        # Susun kembali format list data agar sejalan dengan pembacaan localStorage web client
        array_stok_terbaru = [{"nama": k, "jumlah": v} for k, v in state["stok_bahan"].items()]
        
        return jsonify({
            "status": "success", 
            "message": f"Bahan {nama_baru} berhasil ditambahkan/diperbarui",
            "semua_stok": array_stok_terbaru
        })
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500


# 🟢 ROUTE: Mengubah kuantitas stok (+/-) secara fleksibel via klik tombol admin atau manipulasi nilai langsung
# 🛠️ PERBAIKAN: Mengganti 'codecs' menjadi 'methods' agar routing POST berfungsi normal tanpa error 404/405
@app.route('/ubah_stok', methods=['POST'])
def ubah_stok():
    try:
        data = request.json
        if not data or 'nama' not in data:
            return jsonify({"status": "error", "message": "Payload tidak lengkap"}), 400
            
        nama_bahan = data['nama']
        
        if nama_bahan in state["stok_bahan"]:
            if 'aksi' in data:
                aksi = data['aksi']
                if aksi == 'tambah':
                    state["stok_bahan"][nama_bahan] += 1
                elif aksi == 'kurang':
                    if state["stok_bahan"][nama_bahan] > 0: # Mengunci batasan minimal agar tidak minus
                        state["stok_bahan"][nama_bahan] -= 1
            elif 'jumlah' in data:
                state["stok_bahan"][nama_bahan] = max(0, int(data['jumlah']))
                
            # Bentuk array balasan untuk memperbarui muatan frontend sekaligus
            array_stok_terbaru = [{"nama": k, "jumlah": v} for k, v in state["stok_bahan"].items()]
            
            return jsonify({
                "status": "success", 
                "stok_baru": state["stok_bahan"][nama_bahan],
                "semua_stok": array_stok_terbaru
            })
        return jsonify({"status": "error", "message": "Bahan tidak ditemukan"}), 404
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500


@app.route('/generate_qris')
def generate_qris():
    data_pembayaran = request.args.get('data', 'https://example.com/pembayaran-anda')
    qr = qrcode.QRCode(version=1, box_size=10, border=5)
    qr.add_data(data_pembayaran)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    return send_file(buf, mimetype='image/png')


@app.route('/get_qr/<path:text>')
def get_qr_endpoint(text):
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip_lokal = s.getsockname()[0]
        s.close()
    except Exception:
        ip_lokal = "127.0.0.1"

    url_pembayaran = f"http://{ip_lokal}:5000/pay/{text}"
    print(f"[QR CODE GENERATED] QR berisi link tautan: {url_pembayaran}")

    qr = qrcode.QRCode(version=1, box_size=10, border=5)
    qr.add_data(url_pembayaran)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    return send_file(buf, mimetype='image/png')


# 🟢 Endpoint stream audio pelanggan menggunakan pemanggilan kode nota kustom
@app.route('/get_audio/<int:tid>')
def get_audio_endpoint(tid):
    all_orders = state["belum_bayar"] + state["antrian"] + state["selesai"]
    pesanan = next((p for p in all_orders if p['id'] == tid), None)
    
    kode_kustom = pesanan['id_pesanan_custom'] if pesanan else f"W{str(tid)[-3:]}"
    kode_ejaan_ai = format_kode_untuk_suara(kode_kustom)
    item_nama = pesanan['item'] if pesanan else "Pesanan Anda"
    
    text_panggil = f"Panggilan untuk kode pesanan {kode_ejaan_ai}. Silahkan mengambil {item_nama}."
    
    try:
        tts = gTTS(text=text_panggil, lang='id')
        buf = io.BytesIO()
        tts.write_to_fp(buf)
        buf.seek(0)
        return send_file(buf, mimetype="audio/mpeg")
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 500


@app.route('/order', methods=['POST'])
@app.route('/checkout', methods=['POST'])
def checkout():
    data = request.json
    if not data:
        return jsonify({"status": "error", "message": "Payload kosong"}), 400

    if 'items' in data and isinstance(data['items'], list):
        summary_list = []
        for item in data['items']:
            qty = item.get('qty', 1)
            nama = item.get('nama', 'Menu').strip()
            summary_list.append(f"{qty} {nama}")
        string_item = ", ".join(summary_list)
    elif 'item' in data:
        string_item = data['item']
    else:
        return jsonify({"status": "error", "message": "Item pesanan wajib diisi"}), 400

    new_id = int(time.time() * 1000) 
    asal_pesanan = data.get('asal', 'Walk-in') 
    
    durasi_detik = hitung_estimasi_backend(string_item)
    total_harga_pesanan = data.get('total') or data.get('total_harga') or 0
    
    if int(total_harga_pesanan) == 0:
        total_harga_pesanan = hitung_harga_backend(string_item)
        
    # --- PERBAIKAN LOGIKA PREFIX YANG LEBIH CERDAS ---
    asal_lower = str(asal_pesanan).lower()
    
    # Deteksi Ojol (G)
    if any(k in asal_lower for k in ['ojek', 'gojek', 'grab', 'shopee', 'ojol', 'food']):
        prefix = 'G'
    # Deteksi Web/Aplikasi (P)
    elif any(k in asal_lower for k in ['web', 'jadwal', 'sistem', 'aplikasi', 'qr', 'online']):
        prefix = 'P'
    # Default Walk-in (W)
    else:
        prefix = 'W'
    # --------------------------------------------------
    
    nomor_formatted = f"{state['nomor_urut_global']:03d}"
    kode_nota_kustom = f"#{prefix}{nomor_formatted}"
    
    # 🟢 LOGIKA OTOMATIS MEMOTONG STOK BAHAN BERDASARKAN KRITERIA PEMBELIAN
    try:
        # Contoh isi string_item: "1 Kopi Aren, 2 Nasi Goreng"
        komponen_menu = string_item.split(',')
        for menu in komponen_menu:
            menu = menu.strip()
            if not menu:
                continue
            
            # Cari angka jumlah (quantity) di dalam string menu
            angka_terdeteksi = re.findall(r'\d+', menu)
            qty_beli = int(angka_terdeteksi[0]) if angka_terdeteksi else 1
            
            # Bersihkan nama menu dari angka untuk dicocokkan ke database stok
            # Contoh: "1 Kopi Aren" -> "Kopi Aren"
            nama_menu_bersih = re.sub(r'\d+', '', menu).strip()
            
            # Melakukan pengecekan kecocokan nama menu (case-insensitive / abaikan huruf besar-kecil)
            for nama_bahan in state["stok_bahan"].keys():
                if nama_menu_bersih.lower() == nama_bahan.lower():
                    # Kurangi stok bahan baku di server, kunci minimal di angka 0 (agar tidak minus)
                    state["stok_bahan"][nama_bahan] = max(0, state["stok_bahan"][nama_bahan] - qty_beli)
                    break
    except Exception as e:
        print(f"⚠️ Gagal memotong stok otomatis: {str(e)}")

    # ------------------------------------------------------------------

    pesanan = {
        "id": new_id, 
        "no_urut": state["nomor_urut_global"], 
        "id_pesanan_custom": kode_nota_kustom,
        "item": string_item, 
        "asal": asal_pesanan, 
        "waktu": data.get('waktu', datetime.datetime.now().strftime("%H:%M")),
        "estimasi_kustom": durasi_detik, 
        "created_at": datetime.datetime.now().isoformat(),
        "pembayaran": data.get('pembayaran', 'Cash'),
        "status": "MENUNGGU KONFIRMASI KASIR",
        "total": total_harga_pesanan,
        "total_harga": total_harga_pesanan
    }
    
    state["belum_bayar"].append(pesanan)
    
    return jsonify({
        "status": "success",
        "success": True,
        "id": new_id,
        "order_id": new_id
    })


@app.route('/pay/<int:tid>')
def pay_page(tid):
    pesanan = next((p for p in state["belum_bayar"] if p['id'] == tid), None)
    sudah_bayar = next((p for p in state["antrian"] if p['id'] == tid), None)
    
    if sudah_bayar:
        return redirect(url_for('index'))
        
    if not pesanan:
        return "<h3 style='text-align:center; margin-top:50px; font-family: sans-serif; color: #6F4E37;'>Error 404: Transaksi Tidak Ditemukan</h3>", 404
        
    kode_nota = pesanan.get('id_pesanan_custom', f"#{pesanan['id']}")
    clean_id_circle = kode_nota.replace("#", "")

    return f"""
    <!DOCTYPE html>
    <html lang="id">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
        <title>Verifikasi Pembayaran | Cafe Fairuz</title>
        <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
        <link rel="stylesheet" href="/sources/style.css">
        <script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
        <style>
            .wave-container-mini {{ display: inline-flex; align-items: center; justify-content: center; position: relative; width: 24px; height: 24px; margin-right: 10px; }}
            .wave-dot-mini {{ width: 12px; height: 12px; background-color: var(--accent, #f39c12); border-radius: 50%; position: absolute; z-index: 2; }}
            .wave-pulse-mini {{ position: absolute; width: 100%; height: 100%; background-color: rgba(243, 156, 18, 0.4); border-radius: 50%; animation: rippleWaveCustom 1.6s infinite ease-out; z-index: 1; }}
            .wave-pulse-mini-2 {{ position: absolute; width: 100%; height: 100%; background-color: rgba(243, 156, 18, 0.2); border-radius: 50%; animation: rippleWaveCustom 1.6s infinite ease-out; animation-delay: 0.4s; z-index: 1; }}
            @keyframes rippleWaveCustom {{ 0% {{ transform: scale(0.6); opacity: 1; }} 100% {{ transform: scale(2.2); opacity: 0; }} }}
            .wrapper-pay-centered {{ display: flex; justify-content: center; align-items: center; min-height: 100vh; width: 100%; padding: 20px 15px; }}
            .btn-kembali-menu {{ display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 12px; background-color: #6F4E37; color: #ffffff; border: none; border-radius: 8px; font-family: 'Poppins', sans-serif; font-weight: 600; font-size: 0.95rem; cursor: pointer; text-decoration: none; transition: background-color 0.2s ease, transform 0.1s ease; box-shadow: 0 4px 6px rgba(111, 78, 55, 0.15); margin-top: 10px; }}
            .btn-kembali-menu:hover {{ background-color: #553c2a; }}
        </style>
    </head>
    <body>
        <div class="wrapper-pay-centered">
            <div class="container" style="margin-top: 0;">
                <div class="card" style="text-align: center;">
                    <h3>☕ Cafe Fairuz</h3>
                    <p style="color: var(--text, #333); opacity: 0.6; font-size: 0.85rem; margin-top: -5px; margin-bottom: 20px;">Nota Pembayaran Digital</p>
                    <div class="q-card-customer-custom">
                        <div class="q-info-customer-box">
                            <span style="font-size: 0.8rem; font-weight: 600; color: #7f8c8d; text-transform: uppercase; letter-spacing: 0.5px; display: block; text-align: left;">Status Pesanan</span>
                            <b style="font-size: 1rem; color: var(--text, #333); display: block; margin-top: 4px;" id="lbl-status-desc">Silakan Lakukan Pembayaran</b>
                        </div>
                        <div class="q-id-customer-circle status-icon-pulse" id="customer-id-circle">{clean_id_circle}</div>
                    </div>
                    <div style="font-size: 0.95rem; font-weight: 600; color: var(--text, #333); display: flex; align-items: center; justify-content: center; margin: 25px 0 10px 0;">
                        <div class="wave-container-mini"><div class="wave-dot-mini"></div><div class="wave-pulse-mini"></div><div class="wave-pulse-mini-2"></div></div>
                        <span class="status-text-highlight" id="lbl-status-text">{pesanan['status']}</span>
                    </div>
                    <div style="margin: 15px 0; text-align: left; background: #f8f9fa; padding: 12px; border-radius: 8px; font-size: 0.9rem;">
                        <div style="display:flex; justify-content:space-between; margin-bottom:5px;"><span>ID Pesanan:</span> <b style="color:#6F4E37;" id="lbl-custom-id">{kode_nota}</b></div>
                        <div style="display:flex; justify-content:space-between; margin-bottom:5px;"><span>Asal:</span> <span>{pesanan['asal']}</span></div>
                        <div style="display:flex; justify-content:space-between;"><span>Metode:</span> <span>{pesanan['pembayaran']}</span></div>
                    </div>
                    <p style="font-size: 0.85rem; color: #64748b; line-height: 1.6; margin: 0 0 15px 0; padding: 0 10px;">Harap tunjukkan halaman gawai ini kepada kasir atau selesaikan scan QR Code untuk memproses verifikasi antrean Anda.</p>
                    <a href="/" class="btn-kembali-menu">⬅️ Kembali ke Menu Utama</a>
                </div>
            </div>
        </div>
        <script>
            window.addEventListener('DOMContentLoaded', () => {{
                Swal.fire({{ title: 'Scan Berhasil!', text: 'Anda berhasil scan qrcode ini, tunggu verifikasi kasir.', icon: 'success', confirmButtonColor: '#6F4E37' }});
            }});
            let currentNotaCustomId = "{kode_nota}";
            async function overrideFrontendDisplay() {{
                try {{
                    let res = await fetch('/monitor');
                    let data = await res.json();
                    let item = data.belum_bayar.find(p => p.id_pesanan_custom === currentNotaCustomId) || data.antrian.find(p => p.id_pesanan_custom === currentNotaCustomId);
                    if (item) {{
                        document.getElementById('lbl-status-text').innerText = item.status;
                        document.getElementById('lbl-status-desc').innerText = (item.status === "MENUNGGU KONFIRMASI KASIR") ? "Silakan Lakukan Pembayaran" : item.status;
                    }}
                    if (data.antrian.some(p => p.id_pesanan_custom === currentNotaCustomId)) {{
                        clearInterval(backupInterval);
                        Swal.fire({{ title: 'Pembayaran Dikonfirmasi!', text: 'Pesanan Anda sedang dimasak.', icon: 'success', timer: 2000, showConfirmButton: false }});
                        setTimeout(() => {{ window.location.href = '/'; }}, 2000);
                    }}
                }} catch(e) {{}}
            }}
            let backupInterval = setInterval(overrideFrontendDisplay, 1500);
        </script>
    </body>
    </html>
    """


@app.route('/acc_bayar', methods=['POST'])
def acc_bayar():
    data = request.json
    if not data or 'id' not in data:
        return jsonify({"status": "error", "message": "ID transaksi diperlukan"}), 400
        
    try:
        tid = int(data.get('id'))
    except (ValueError, TypeError):
        return jsonify({"status": "error", "message": "Format ID tidak valid"}), 400

    estimasi_dari_admin = data.get('estimasi') 
    pesanan = next((p for p in state["belum_bayar"] if p['id'] == tid), None)
    
    if pesanan:
        durasi_detik_valid = int(estimasi_dari_admin) if estimasi_dari_admin else hitung_estimasi_backend(pesanan['item'])

        pesanan["status"] = "SEDANG DIMASAK"
        pesanan["status_pembayaran"] = "LUNAS"
        pesanan["no_urut"] = state["nomor_urut_global"]
        pesanan["estimasi_kustom"] = durasi_detik_valid
        
        state["antrian"].append(pesanan)
        state["belum_bayar"] = [p for p in state["belum_bayar"] if p['id'] != tid]
        
        kode_ejaan = format_kode_untuk_suara(pesanan['id_pesanan_custom'])
        notify(f"Pesanan kode {kode_ejaan} berhasil diverifikasi.")
        
        state["nomor_urut_global"] += 1
        return jsonify({"status": "success", "estimasi_kustom": durasi_detik_valid})
        
    return jsonify({"status": "error", "message": "Pesanan tidak ditemukan"}), 404


@app.route('/ubah_estimasi', methods=['POST'])
def ubah_estimasi():
    data = request.json
    try:
        tid = int(data.get('id'))
        estimasi_kustom = int(data.get('estimasi_kustom', 0))
    except (ValueError, TypeError):
        return jsonify({"status": "error", "message": "Data tidak valid"}), 400
    
    for p in state["antrian"]:
        if p['id'] == tid:
            p['estimasi_kustom'] = estimasi_kustom
            return jsonify({"status": "success", "message": "Estimasi waktu diperbarui"})
    return jsonify({"status": "error", "message": "ID tidak ditemukan"}), 404


@app.route('/selesai', methods=['POST'])
def selesai():
    data = request.json
    try:
        tid = int(data.get('id'))
    except (ValueError, TypeError):
        return jsonify({"status": "error", "message": "ID tidak valid"}), 400
    
    if 'estimasi_kustom' in data:
        for p in state["antrian"]:
            if p['id'] == tid:
                p['estimasi_kustom'] = int(data['estimasi_kustom'])
                return jsonify({"status": "updated"})
                
    pesanan = next((p for p in state["antrian"] if p['id'] == tid), None)
    if pesanan:
        pesanan["status"] = "SIAP AMBIL"
        state["selesai"].append(pesanan)
        state["antrian"] = [p for p in state["antrian"] if p['id'] != tid]
        
        kode_ejaan = format_kode_untuk_suara(pesanan['id_pesanan_custom'])
        notify(f"Pesanan kode {kode_ejaan} siap diambil.")
        
        state["data_panggilan"] = {
            "panggil_id": str(tid),
            "panggil_no_urut": pesanan['id_pesanan_custom'], 
            "panggil_item": pesanan['item'],
            "updated_at": time.time() * 1000
        }
        return jsonify({"status": "done"})
    
    return jsonify({"status": "error", "message": "ID tidak ditemukan"}), 404


@app.route('/panggil', methods=['POST'])
def panggil():
    data = request.json
    try:
        id_panggil = int(data.get('id'))
    except (ValueError, TypeError):
        return jsonify({"status": "error", "message": "ID tidak valid"}), 400
        
    all_orders = state["antrian"] + state["selesai"]
    pesanan = next((p for p in all_orders if p['id'] == id_panggil), None)
    
    kode_kustom = pesanan['id_pesanan_custom'] if pesanan else f"W{str(id_panggil)[-3:]}"
    kode_ejaan = format_kode_untuk_suara(kode_kustom)
    item_nama = pesanan['item'] if pesanan else "Pesanan Anda"

    state["data_panggilan"] = {
        "panggil_id": str(id_panggil),
        "panggil_no_urut": kode_kustom, 
        "panggil_item": item_nama,
        "updated_at": time.time() * 1000
    }
    
    notify(f"Panggilan untuk kode pesanan {kode_ejaan}. Silahkan mengambil {item_nama}.")
    return jsonify({"status": "calling"})


@app.route('/batal/<int:tid>', methods=['DELETE'])
def batal_pesanan_pelanggan(tid):
    pesanan = next((p for p in state["belum_bayar"] if p['id'] == tid), None)
    sudah_diproses = next((p for p in state["antrian"] if p['id'] == tid), None)
    
    if sudah_diproses:
        return jsonify({"status": "error", "message": "Pesanan sudah dikonfirmasi kasir."}), 400
        
    if pesanan:
        raw_id = pesanan.get('id_pesanan_custom') or pesanan.get('id')
        kode_bersih = str(raw_id).replace("#", "") if raw_id else "ID Tidak Ditemukan"
        
        tid_int = int(tid) 
        state["belum_bayar"] = [p for p in state["belum_bayar"] if int(p.get('id', 0)) != tid_int]
        
        notify(f"Antrian pesanan {kode_bersih} telah dibatalkan oleh pelanggan.")
        return jsonify({"status": "success"})
        
    return jsonify({"status": "error", "message": "Pesanan tidak ditemukan"}), 404
        

@app.route('/delete_permanent', methods=['POST'])
def delete_permanent():
    try:
        tid = int(request.json.get('id'))
        state["belum_bayar"] = [p for p in state["belum_bayar"] if p['id'] != tid]
        state["antrian"] = [p for p in state["antrian"] if p['id'] != tid]
        state["selesai"] = [p for p in state["selesai"] if p['id'] != tid]
        return jsonify({"status": "deleted"})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400


@app.route('/clear_done', methods=['POST'])
def clear_done():
    try:
        state["selesai"] = []
        return jsonify({"status": "success"})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400


@app.route('/clear_all_done', methods=['POST'])
def clear_all_done():
    try:
        state["belum_bayar"] = []
        state["antrian"] = []
        state["selesai"] = []
        state["nomor_urut_global"] = 1  
        return jsonify({"status": "success"})
    except Exception as e:
        return jsonify({"status": "error", "message": str(e)}), 400


if __name__ == '__main__':
    # Menjalankan Flask di port 5000 dengan mode debug aktif
    app.run(host='0.0.0.0', port=5000, debug=True)