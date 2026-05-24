// =========================================================================
// GLOBAL STATE & STORAGE MANAGEMENT
// =========================================================================
let callCounters = JSON.parse(localStorage.getItem('cafe_fairuz_calls') || "{}");
// Set memori global untuk mencatat ID mana saja yang sudah otomatis dipindahkan ke siap ambil agar tidak spam request
let autoDoneIds = new Set();
// Map global untuk menyimpan interval hitung mundur per ID pesanan agar tidak bentrok
let countdownIntervals = {};
// Map global untuk menyimpan kode unik (P001, W001, G001) agar bisa diakses oleh fungsi suara
let globalDisplayIdMap = {};
// Map global untuk menyimpan rincian item pesanan agar bisa diakses oleh fungsi suara
let globalItemMap = {};

// 🚀 ANTREAN SUARA GLOBAL AGAR PANGGILAN BERSAMAAN TIDAK BENTROK (FRONTEND APP)
let speechQueue = [];
let isSpeaking = false;

// --- DATABASE MENU ---
const databaseMenu = {
    'Air Putih': 3, 'Kopi Aren': 3, 'Kopi Susu': 3, 'Matcha Latte': 3,
    'Blue Lagoon': 3, 'Kentang Goreng': 6, 'Roti Bakar': 6,
    'Mie Goreng': 6, 'Nasi Goreng': 6
};

// --- LOGIKA MENENTUKAN PREFIX BERDASARKAN ASAL ---
function getPrefixAsal(asal) {
    if (!asal) return "W";
    let label = String(asal).toLowerCase().trim();
    
    // 🛵 1. Klasifikasi Ojek Online (G)
    if (
        label.includes('ojek') || 
        label.includes('online') || 
        label.includes('grab') || 
        label.includes('gojek') || 
        label.includes('shopee') || 
        label.includes('ojol') ||
        label.includes('food')
    ) {
        return "G"; 
    } 
    // 🌐 2. Klasifikasi Web App / QR Online (P)
    else if (
        label.includes('web') || 
        label.includes('jadwal') || 
        label.includes('sistem') || 
        label.includes('aplikasi') || 
        label.includes('qr') ||
        label.includes('net') ||
        label.includes('link')
    ) {
        return "P"; 
    }
    // 🚶 3. Default Walk-In
    return "W"; 
}

// --- LOGIKA ESTIMASI ---
function getEstimasiWaktu(itemString) {
    if (!itemString) return 6;
    const items = itemString.split(',');
    let total = 0;
    items.forEach(item => {
        const trimmed = item.trim();
        const match = trimmed.match(/^(\d+)\s+(.+)$/);
        let qty = match ? parseInt(match[1], 10) : 1;
        let nama = match ? match[2].trim() : trimmed;

        const target = Object.keys(databaseMenu).find(k => k.toLowerCase() === nama.toLowerCase());
        if (target) {
            total += (databaseMenu[target] * qty);
        } else {
            const low = nama.toLowerCase();
            if (['mie', 'nasi', 'kentang', 'roti', 'goreng', 'bakar'].some(k => low.includes(k))) total += (6 * qty);
            else if (['kopi', 'teh', 'matcha', 'latte', 'susu', 'air'].some(k => low.includes(k))) total += (3 * qty);
            else total += 4 * qty;
        }
    });
    return total;
}

// --- HELPER UNTUK MENGHITUNG TOTAL PCS DARI STRING ITEM ---
function hitungTotalPcs(itemString) {
    if (!itemString) return 0;
    const matches = itemString.match(/\d+/g);
    if (!matches) return 0;
    return matches.reduce((total, num) => total + parseInt(num, 10), 0);
}

// --- MONITORING & REFRESH ENGINE ---
async function refresh() {
    try {
        const ts = Date.now();
        const baseUrl = window.location.origin;

        // Ambil data antrian monitor dan status panggilan dari Flask secara bersamaan
        const [resMonitor, resPanggil] = await Promise.allSettled([
            fetch(`${baseUrl}/monitor?t=${ts}`),
            fetch(`${baseUrl}/cek_panggilan?t=${ts}`)
        ]);

        // Validasi koneksi
        if (resMonitor.status === 'rejected' || !resMonitor.value.ok) {
            console.warn("Koneksi ke server Flask terputus. Mencoba menghubungkan kembali...");
            return; 
        }

        const data = await resMonitor.value.json();
        if (!data) return;

        const panggilData = (resPanggil.status === 'fulfilled' && resPanggil.value.ok) ? await resPanggil.value.json() : { panggil_id: "0" };
        const idSedangDipanggil = String(panggilData?.panggil_id || "0");

        // Update Angka di Counter Atas Dashboard
        if (document.getElementById('count-unpaid')) document.getElementById('count-unpaid').innerText = data?.belum_bayar?.length || 0;
        if (document.getElementById('count-active')) document.getElementById('count-active').innerText = data?.antrian?.length || 0;
        if (document.getElementById('count-done')) document.getElementById('count-done').innerText = data?.selesai?.length || 0;

        // 🎯 MAP KODE UNIK BERDASARKAN ID CUSTOM BACKEND
        let counters = { W: 1, G: 1, P: 1 };
        let displayIdMap = {}; 
        let itemMap = {};

        // Proteksi ekstra: pastikan data berwujud array sebelum di-spread
        const semuaPesanan = [
            ...(Array.isArray(data?.belum_bayar) ? data.belum_bayar : []),
            ...(Array.isArray(data?.antrian) ? data.antrian : []),
            ...(Array.isArray(data?.selesai) ? data.selesai : [])
        ];

        semuaPesanan.sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10));

        if (Array.isArray(semuaPesanan)) {
            semuaPesanan.forEach(o => {
                if (o && o.id) {
                    if (o.id_pesanan_custom) {
                        displayIdMap[String(o.id)] = o.id_pesanan_custom;
                    } else {
                        let prefix = getPrefixAsal(o.asal);
                        let nomorUrut = String(counters[prefix]).padStart(3, '0');
                        displayIdMap[String(o.id)] = `#${prefix}${nomorUrut}`;
                        counters[prefix]++; 
                    }
                    itemMap[String(o.id)] = o.item || "";
                }
            });
        }

        globalDisplayIdMap = displayIdMap;
        globalItemMap = itemMap;

        // Helper Visual Badge Jenis Orderan
        const getBadgeAsal = (asalString) => {
            let label = String(asalString || '').toLowerCase();
            if (label.includes('ojek') || label.includes('online') || label.includes('grab') || label.includes('gojek') || label.includes('shopee')) {
                return `<span style="background: #2ecc71; color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; font-weight: bold;">🛵 OJEK ONLINE</span>`;
            } else if (label.includes('web') || label.includes('jadwal') || label.includes('sistem') || label.includes('aplikasi') || label.includes('qr')) {
                return `<span style="background: #3498db; color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; font-weight: bold;">🌐 WEB APP</span>`;
            } else {
                return `<span style="background: #718093; color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; font-weight: bold;">🚶 WALK-IN</span>`;
            }
        };

        // Helper Format Item Menjadi List Bersih
        const formatItemList = (itemString) => {
            if (!itemString) return '-';
            return itemString.split(',').map(item => {
                const trimmed = item.trim();
                const match = trimmed.match(/^(\d+)(?:x|X)?\s+(.+)$/);
                if (match) {
                    return `<div style="margin-bottom: 2px; font-size: 0.95rem; color: #2c3e50;">🔹 <b>${match[1]}x</b> ${match[2].trim()}</div>`;
                }
                return `<div style="margin-bottom: 2px; font-size: 0.95rem; color: #2c3e50;">🔹 <b>1x</b> ${trimmed}</div>`;
            }).join('');
        };

        const listIdSelesaiServer = new Set((Array.isArray(data?.selesai) ? data.selesai : []).map(o => String(o.id)));

        // 1. RENDER KASIR: MENUNGGU PEMBAYARAN
        const unpaidList = document.getElementById('unpaid-list') || document.getElementById('tbody-belum-bayar');
        if (unpaidList) {
            unpaidList.innerHTML = data.belum_bayar?.length ? data.belum_bayar.map(o => `
                <div class="q-item" style="border-left: 5px solid #f39c12; background: #fffcf5; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; padding: 10px; border-radius: 6px; box-shadow: 0 2px 4px rgba(0,0,0,0.04);">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div class="q-id-box" style="background: #f39c12; color: white; padding: 8px 12px; border-radius: 4px; font-weight: bold; min-width: 75px; text-align: center;"><span>${displayIdMap[String(o.id)] || '---'}</span></div>
                        <div class="info">
                            <div class="menu-details">${formatItemList(o.item)}</div>
                            <div style="margin-top: 4px;">${getBadgeAsal(o.asal)} <small style="color:#7f8c8d;">(${o.asal || 'Kasir Offline'})</small></div>
                        </div>
                    </div>
                    <div class="btn-group" style="display: flex; gap: 6px;">
                        <button onclick="accPembayaran('${o.id}', '${encodeURIComponent(o.item)}')" class="btn" style="background:#27ae60; color:white; border:none; padding:6px 12px; border-radius:4px; cursor:pointer; font-weight:600;">✓ ACC</button>
                        <button onclick="deletePermanent('${o.id}')" class="btn btn-del" style="background:#e74c3c; color:white; border:none; padding:6px 12px; border-radius:4px; cursor:pointer; font-weight:600;">TOLAK</button>
                    </div>
                </div>`).join('') : '<div class="empty-state" style="text-align:center; padding:15px; color:#7f8c8d;">Tidak ada pesanan menunggu.</div>';
        }

        // 2. RENDER DAPUR: ANTRIAN MASAK
        const list = document.getElementById('admin-queue-container') || document.getElementById('admin-list') || document.getElementById('tbody-antrian');
        if (list) {
            const antrianDapurBersih = (data.antrian || []).filter(o => !listIdSelesaiServer.has(String(o.id)));

            list.innerHTML = antrianDapurBersih.length ? antrianDapurBersih.map(o => {
                let totalDetikMulai = parseInt(o.estimasi_kustom || o.estimasi || getEstimasiWaktu(o.item) * 60, 10);
                let spanTimerId = `timer-dapur-${o.id}`;
                
                initLiveTimer(o.id, totalDetikMulai, spanTimerId);

                return `
                <div class="q-item ${idSedangDipanggil === String(o.id) ? 'active-border' : ''}" style="margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; padding: 10px; border-radius: 6px; background:#fff; border-left:5px solid #3498db; box-shadow: 0 2px 4px rgba(0,0,0,0.04);">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div class="q-id-box" style="background: #3498db; color: white; padding: 8px 12px; border-radius: 4px; font-weight: bold; min-width: 75px; text-align: center;"><span>${displayIdMap[String(o.id)] || '---'}</span></div>
                        <div class="info">
                            <div class="menu-details">${formatItemList(o.item)}</div>
                            <div style="margin: 4px 0;">${getBadgeAsal(o.asal)}</div>
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <span id="${spanTimerId}" class="status-tag" style="background: #e67e22; color: white; padding: 2px 6px; border-radius: 4px; font-size: 0.8em; font-weight: bold;">⏳ Menghitung...</span>
                                <button onclick="prosesPesanan('${o.id}', '${encodeURIComponent(o.item)}')" class="btn" style="background: #34495e; color: white; padding: 2px 6px; font-size: 0.75rem; border:none; cursor:pointer; border-radius: 4px;">⚙️ Edit</button>
                            </div>
                        </div>
                    </div>
                    <div class="btn-group" style="display: flex; gap: 6px;">
                        <button onclick="callCustomer('${o.id}')" class="btn btn-call" style="background:#f1c40f; color:#333; border:none; padding:8px 12px; border-radius:4px; cursor:pointer; font-size:1.1rem;">📢</button>
                        <button onclick="tandaiSelesai('${o.id}')" class="btn btn-done" style="background:#2ecc71; color:white; border:none; padding:8px 12px; border-radius:4px; cursor:pointer; font-weight:bold;">SELESAI</button>
                    </div>
                </div>`;
            }).join('') : '<div class="empty-state" style="text-align:center; padding:15px; color:#7f8c8d;">Dapur bersih!</div>';
            
            Object.keys(countdownIntervals).forEach(idKey => {
                const masihAda = antrianDapurBersih.some(ant => String(ant.id) === String(idKey));
                if (!masihAda || listIdSelesaiServer.has(String(idKey))) {
                    clearInterval(countdownIntervals[idKey]);
                    delete countdownIntervals[idKey];
                    localStorage.removeItem(`target_time_end_${idKey}`);
                }
            });
        }

        // 3. RENDER SIAP AMBIL: PESANAN SELESAI
        const doneList = document.getElementById('admin-ready-container') || document.getElementById('done-list') || document.getElementById('tbody-selesai');
        if (doneList) {
            doneList.innerHTML = data.selesai?.length ? data.selesai.map(o => {
                let idStr = String(o.id);
                
                if (countdownIntervals[idStr]) {
                    clearInterval(countdownIntervals[idStr]);
                    delete countdownIntervals[idStr];
                    localStorage.removeItem(`target_time_end_${idStr}`);
                }

                return `
                <div class="q-item" style="border-left: 5px solid #27ae60; background: #fafffa; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; padding: 10px; border-radius: 6px; box-shadow: 0 2px 4px rgba(0,0,0,0.04);">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div class="q-id-box" style="background: #27ae60; color: white; padding: 8px 12px; border-radius: 4px; font-weight: bold; min-width: 75px; text-align: center;"><span>${displayIdMap[idStr] || '---'}</span></div>
                        <div class="info">
                            <div class="menu-details">${formatItemList(o.item)}</div>
                            <div style="margin-top: 4px;">${getBadgeAsal(o.asal)}</div>
                        </div>
                    </div>
                    <div class="btn-group" style="display: flex; gap: 6px;">
                        <button onclick="callCustomer('${o.id}')" class="btn btn-call" style="background:#f1c40f; color:#333; border:none; padding:8px 12px; border-radius:4px; cursor:pointer; font-size:1.1rem;">📢</button>
                        <button onclick="deletePermanent('${o.id}')" class="btn btn-del" style="background: #c0392b; color:white; border:none; padding:8px 12px; border-radius:4px; cursor:pointer;">🗑️ Clear</button>
                    </div>
                </div>`;
            }).join('') : '<div class="empty-state" style="text-align:center; padding:15px; color:#7f8c8d;">Belum ada pesanan siap ambil.</div>';
        }

        // --- 4. RENDER LIVE STOK BAHAN ---
   // --- 4. RENDER LIVE STOK BAHAN ---
const stokContainer = document.getElementById('stok-bahan-container') || document.getElementById('live-stok-list') || document.querySelector('.live-stok-section');
if (stokContainer) {
    // 🟢 SINKRONISASI: data.stok_bahan sekarang adalah Array, bukan Object biasa lagi
    if (data.stok_bahan && Array.isArray(data.stok_bahan)) {
        stokContainer.innerHTML = data.stok_bahan.map(bahan => {
            let namaBahan = bahan.nama;
            let qty = bahan.jumlah;
            return `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px 15px; border-bottom: 1px solid #f1f2f6; font-size: 0.95rem;">
                    <span style="color: #2c3e50; font-weight: 500;">📋 ${namaBahan}</span>
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <button onclick="ubahStokBahan('${namaBahan}', 'kurang')" style="background: #e74c3c; color: white; border: none; border-radius: 4px; width: 26px; height: 26px; cursor: pointer; font-weight: bold; display: flex; align-items: center; justify-content: center;">-</button>
                        <span style="background: #e1b12c; color: white; padding: 3px 12px; border-radius: 20px; font-size: 0.85rem; font-weight: bold; min-width: 45px; text-align: center;">${qty} pcs</span>
                        <button onclick="ubahStokBahan('${namaBahan}', 'tambah')" style="background: #2ecc71; color: white; border: none; border-radius: 4px; width: 26px; height: 26px; cursor: pointer; font-weight: bold; display: flex; align-items: center; justify-content: center;">+</button>
                    </div>
                </div>
            `;
        }).join('');
    } else {
        stokContainer.innerHTML = '<div class="empty-state" style="text-align:center; padding:15px; color:#7f8c8d;">Gagal memuat data stok bahan baku.</div>';
    }
}
    } catch (err) {
        console.error("Error pada Engine Refresh:", err);
    }
}

// --- ENGINE HITUNG MUNDUR DETIK DEMI DETIK (ANTI REFRESH / TIMEOUT RESET) ---
function initLiveTimer(id, durasiDetik, elementId) {
    let idStr = String(id);
    if (countdownIntervals[idStr]) return;

    let storageKey = `target_time_end_${idStr}`;
    let targetTime = localStorage.getItem(storageKey);

    if (!targetTime) {
        targetTime = Date.now() + (durasiDetik * 1000);
        localStorage.setItem(storageKey, targetTime);
    } else {
        targetTime = parseInt(targetTime, 10);
    }

    if (Date.now() >= targetTime) {
        localStorage.removeItem(storageKey);
        if (!autoDoneIds.has(idStr)) {
            autoDoneIds.add(idStr);
            autoPindahKeSiapAmbil(id);
        }
        return;
    }

    countdownIntervals[idStr] = setInterval(() => {
        let el = document.getElementById(elementId);
        if (!el) {
            clearInterval(countdownIntervals[idStr]);
            delete countdownIntervals[idStr];
            return;
        }

        let sisaMiliDetik = targetTime - Date.now();
        let sisaWaktuDetik = Math.ceil(sisaMiliDetik / 1000);

        if (sisaWaktuDetik <= 0) {
            clearInterval(countdownIntervals[idStr]);
            delete countdownIntervals[idStr];
            localStorage.removeItem(storageKey);

            if (!autoDoneIds.has(idStr)) {
                autoDoneIds.add(idStr);
                autoPindahKeSiapAmbil(id);
            }
            return;
        }

        let menit = Math.floor(sisaWaktuDetik / 60);
        let detik = sisaWaktuDetik % 60;
        let displayDetik = String(detik).padStart(2, '0');

        el.innerText = `🔥 ${menit}:${displayDetik}`;
    }, 1000);
}

// --- FUNGSI TAMBAH BAHAN BARU (MENGHILANGKAN ERROR REFERENCEERROR) ---
async function tambahBahanBaruPrompt() {
    // Handler penyesuaian jika template tidak memuat SweetAlert2 secara penuh, fallback ke default prompt
    if (typeof Swal === 'undefined') {
        let namaBahan = prompt("Masukkan nama jenis bahan baru (contoh: Susu Full Cream):");
        if (namaBahan && namaBahan.trim() !== "") {
            eksekusiTambahBahanBackend(namaBahan.trim());
        }
        return;
    }

    const { value: namaBahan } = await Swal.fire({
        title: 'Tambah Jenis Bahan Baru',
        input: 'text',
        inputPlaceholder: 'Masukkan nama bahan (contoh: Susu Full Cream)',
        showCancelButton: true,
        confirmButtonText: 'Simpan',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#27ae60',
        inputValidator: (value) => {
            if (!value || value.trim() === "") {
                return 'Nama bahan tidak boleh kosong!';
            }
        }
    });

    if (namaBahan) {
        eksekusiTambahBahanBackend(namaBahan.trim());
    }
}

// Helper Eksekusi AJAX Tambah Bahan
async function eksekusiTambahBahanBackend(namaBahan) {
    try {
        const baseUrl = window.location.origin;
        const res = await fetch(`${baseUrl}/tambah_bahan`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nama: namaBahan })
        });

        if (res.ok) {
            if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'success', title: 'Berhasil!', text: `Bahan "${namaBahan}" ditambahkan.`, timer: 1500, showConfirmButton: false });
            }
            refresh();
        } else {
            let errData = await res.json();
            if (typeof Swal !== 'undefined') Swal.fire('Gagal', errData.message || 'Gagal menyimpan bahan.', 'error');
            else alert("Gagal: " + errData.message);
        }
    } catch (error) {
        console.error("Error saat menyimpan bahan baru:", error);
    }
}

// --- FUNGSI OTOMATISASI PINDAH KOLOM ---
async function autoPindahKeSiapAmbil(id) {
    const baseUrl = window.location.origin;
    try {
        await fetch(`${baseUrl}/selesai`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ id: parseInt(id, 10) })
        });
        // Biarkan audio diproses lewat engine terpadu callCustomer
        callCustomer(id);
    } catch (err) {
        console.error("Gagal melakukan auto-pindah status:", err);
    }
}

// --- ACTION HANDLERS (MANUAL BUTTONS) ---
async function accPembayaran(id, encodedItem) {
    const item = decodeURIComponent(encodedItem);
    const est = getEstimasiWaktu(item) * 60;
    
    let idStr = String(id);
    localStorage.setItem(`target_time_end_${idStr}`, Date.now() + (est * 1000));

    try {
        await fetch(`${window.location.origin}/acc_bayar`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ id: parseInt(id, 10), estimasi: est })
        });
        refresh();
    } catch (e) {
        console.error("Error ACC Pembayaran:", e);
    }
}

async function prosesPesanan(id, encodedItem) {
    const item = decodeURIComponent(encodedItem);
    const estimasiDefaultMenit = getEstimasiWaktu(item) || 6;

    if (typeof Swal === 'undefined') {
        let menitText = prompt('Masukkan durasi pengerjaan baru (Menit):', estimasiDefaultMenit);
        let menit = parseInt(menitText);
        if (menit && menit > 0) eksekusiUbahEstimasi(id, menit);
        return;
    }

    const { value: menit } = await Swal.fire({ 
        title: 'Edit Waktu Masak', 
        text: 'Masukkan durasi pengerjaan baru (Menit):',
        input: 'number', 
        inputValue: estimasiDefaultMenit,
        showCancelButton: true,
        confirmButtonText: 'Simpan',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#6F4E37',
        inputValidator: (value) => {
            if (!value || parseInt(value, 10) <= 0) {
                return 'Waktu memasak harus diisi minimal 1 menit!';
            }
        }
    });
    
    if (menit) {
        eksekusiUbahEstimasi(id, menit);
    }
}

async function eksekusiUbahEstimasi(id, menit) {
    try {
        const baseUrl = window.location.origin;
        let idStr = String(id);
        let durasiDetikBaru = parseInt(menit, 10) * 60;
        
        let spanTimerId = `timer-dapur-${idStr}`;
        let el = document.getElementById(spanTimerId);
        if (el) el.innerText = `⏳ Updating...`;

        autoDoneIds.delete(idStr);
        
        if (countdownIntervals[idStr]) {
            clearInterval(countdownIntervals[idStr]);
            delete countdownIntervals[idStr];
        }

        localStorage.setItem(`target_time_end_${idStr}`, Date.now() + (durasiDetikBaru * 1000));

        await fetch(`${baseUrl}/ubah_estimasi`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ 
                id: parseInt(id, 10), 
                estimasi_kustom: durasiDetikBaru
            })
        });
        
        refresh();
    } catch (error) {
        console.error("Gagal melakukan update durasi menit:", error);
    }
}

async function tandaiSelesai(id) {
    let idStr = String(id);
    autoDoneIds.add(idStr);
    localStorage.removeItem(`target_time_end_${idStr}`);
    if (countdownIntervals[idStr]) {
        clearInterval(countdownIntervals[idStr]);
        delete countdownIntervals[idStr];
    }
    try {
        await fetch(`${window.location.origin}/selesai`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ id: parseInt(id, 10) })
        });
        callCustomer(id);
    } catch(e) {
        console.error("Error tandai selesai:", e);
    }
}

// 🔊 INDUK UTAMA SUARA PANGGILAN KODE UNIK
async function callCustomer(id) {
    // 1. Kirim trigger panggilan ke server Flask agar monitor monitor.html ikut berubah/memutar bel gTTS
    try {
        await fetch(`${window.location.origin}/panggil`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ id: parseInt(id, 10) })
        });
    } catch (e) {
        console.warn("Gagal mengirim data panggil ke server:", e);
    }

    // 2. Pembacaan Audio Sisi Frontend menggunakan Web Speech API (Pencegah Tabrakan)
    let kodeUnik = globalDisplayIdMap[String(id)];
    let rincianItem = globalItemMap[String(id)] || "";

    if (kodeUnik) {
        let cleanCode = kodeUnik.replace("#", "").trim();
        let prefix = cleanCode.charAt(0); 
        let angkaPart = cleanCode.substring(1); 

        let ejaanAngka = angkaPart.split('').map(digit => {
            return digit === '0' ? 'kosong' : digit;
        }).join(' ');

        let totalPcs = hitungTotalPcs(rincianItem);
        let teksPanggilan = `Pesanan nomor, ${prefix} ${ejaanAngka}, silakan ambil, ${totalPcs} pesanan yang dipesan.`;

        speechQueue.push(teksPanggilan);
        prosesAntreanSuara();
    }
    refresh();
}

// 🔄 ENGINE PEMUTAR ANTREAN SUARA AI SECARA BERGANTIAN (FRONTEND SPEECH SYNTHESIS)
function prosesAntreanSuara() {
    if (!('speechSynthesis' in window) || isSpeaking || speechQueue.length === 0) return;

    isSpeaking = true;
    let teksBerikutnya = speechQueue.shift(); 

    let utterance = new SpeechSynthesisUtterance(teksBerikutnya);
    utterance.lang = 'id-ID'; 
    utterance.rate = 0.88;    
    utterance.pitch = 1.0;

    utterance.onend = function() {
        isSpeaking = false;
        setTimeout(prosesAntreanSuara, 800); 
    };

    utterance.onerror = function() {
        isSpeaking = false;
        setTimeout(prosesAntreanSuara, 500);
    };

    window.speechSynthesis.speak(utterance);
}

async function deletePermanent(id) {
    let idStr = String(id);
    autoDoneIds.delete(idStr);
    localStorage.removeItem(`target_time_end_${idStr}`);
    if (countdownIntervals[idStr]) {
        clearInterval(countdownIntervals[idStr]);
        delete countdownIntervals[idStr];
    }
    try {
        await fetch(`${window.location.origin}/delete_permanent`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ id: parseInt(id, 10) })
        });
        refresh();
    } catch (e) {
        console.error("Error menghapus data:", e);
    }
}

// Pembersihan total frontend memori cache & localStorage
async function clearAllDone() {
    if (typeof Swal === 'undefined') {
        if (confirm("Hapus TOTAL seluruh data pesanan dan mereset ulang nomor urut?")) {
            eksekusiClearAllDoneBackend();
        }
        return;
    }

    const konfirmasi = await Swal.fire({
        title: 'Hapus Semua Antrean?',
        text: 'Tindakan ini akan menghapus TOTAL seluruh data pesanan dan mereset ulang nomor urut ke awal (P001, W001, G001)!',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: 'Ya, Hapus Semua!',
        cancelButtonText: 'Batal'
    });
    
    if (konfirmasi.isConfirmed) {
        eksekusiClearAllDoneBackend();
    }
}

async function eksekusiClearAllDoneBackend() {
    try {
        Object.keys(countdownIntervals).forEach(idStr => {
            clearInterval(countdownIntervals[idStr]);
            delete countdownIntervals[idStr];
            localStorage.removeItem(`target_time_end_${idStr}`);
        });

        autoDoneIds.clear();
        localStorage.removeItem('cafe_fairuz_calls'); 
        callCounters = {}; 

        const res = await fetch(`${window.location.origin}/clear_all_done`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'}
        });

        if (res.ok) {
            if (typeof Swal !== 'undefined') Swal.fire('Berhasil!', 'Semua data telah dihapus & nomor urut direset.', 'success');
        }
        refresh();
    } catch (e) { 
        console.error("Gagal melakukan pembersihan total antrean:", e); 
    }
}

// --- FUNGSI UPDATE STOK (PLUS / MINUS) VIA AJAX ---
async function ubahStokBahan(namaBahan, aksi) {
    try {
        const baseUrl = window.location.origin;
        const res = await fetch(`${baseUrl}/ubah_stok`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nama: namaBahan, aksi: aksi })
        });

        if (res.ok) {
            const data = await res.json();
            
            if (data.status === 'success' && data.semua_stok) {
                // 🟢 Ambil data array terbaru dari server dan simpan dengan aman
                localStorage.setItem('stok_bahan', JSON.stringify(data.semua_stok));
                
                // Jalankan fungsi refresh untuk langsung memperbarui tampilan kartu live stok di dashboard
                if (typeof refresh === "function") {
                    refresh(); 
                }
            } else {
                console.error("Server merespons tetapi status gagal:", data.message);
            }
        } else {
            console.error("Gagal memperbarui stok di server. Status:", res.status);
        }
    } catch (error) {
        console.error("Error koneksi saat ubah stok:", error);
    }
}

// --- AUTO RUN ENGINE ---
setInterval(refresh, 2000);
document.addEventListener('DOMContentLoaded', refresh);