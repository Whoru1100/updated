// =========================================================================
// 1. GLOBAL VARIABLES & STATE MANAGEMENT
// =========================================================================
let cart = [];
let myOrderIds = JSON.parse(localStorage.getItem('my_orders') || "[]");
let lastCallTimestamp = Number(localStorage.getItem('last_call_time')) || 0; 
let isCalling = false; 

let panggilOtomatisSukses = {};
let terakhirDiputarId = sessionStorage.getItem('last_played_voice_id') || null;
let diprosesPanggilanId = null; 

let selectedPaymentMethod = ''; 
let globalAudioElement = null;
let activeCountdowns = {};
let callQueue = [];

// Tambahan internal guard untuk mencegah duplikasi pemutaran audio secara simultan
let audioSedangBerputar = false;

if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission();
}

// =========================================================================
// 1.3. HELPER TIP GENERATOR (DINAMIS SESUAI ASAL PESANAN)
// =========================================================================
function dapatkanTipByAsal(asal) {
    const cleanAsal = String(asal).toUpperCase().trim();
    if (cleanAsal.includes("GRAB") || cleanAsal.includes("GOJEK") || cleanAsal.includes("OJOL") || cleanAsal.includes("OJEK")) {
        return 2000; 
    } else if (cleanAsal.includes("JADWAL") || cleanAsal.includes("APPS") || cleanAsal.includes("WEB")) {
        return 1000; 
    }
    return 500; 
}

// =========================================================================
// 1.5. HELPER PREFIX GENERATOR
// =========================================================================
function dapatkanPrefixDanFilter(asal, semuaPesananGlobal) {
    const cleanAsal = String(asal).toUpperCase().trim();
    let prefix = "W"; 

    if (cleanAsal.includes("GRAB") || cleanAsal.includes("GOJEK") || cleanAsal.includes("OJOL") || cleanAsal.includes("OJEK")) {
        prefix = "G";
    } else if (cleanAsal.includes("JADWAL") || cleanAsal.includes("APPS") || cleanAsal.includes("WEB")) {
        prefix = "P";
    }

    const pesananKategoriSama = semuaPesananGlobal.filter(item => {
        const itemAsal = String(item.asal || "").toUpperCase().trim();
        if (prefix === "G") return (itemAsal.includes("GRAB") || itemAsal.includes("GOJEK") || itemAsal.includes("OJOL") || itemAsal.includes("OJEK"));
        if (prefix === "P") return (itemAsal.includes("JADWAL") || itemAsal.includes("APPS") || itemAsal.includes("WEB"));
        return (!itemAsal.includes("GRAB") && !itemAsal.includes("GOJEK") && !itemAsal.includes("OJOL") && !itemAsal.includes("OJEK") && 
                !itemAsal.includes("JADWAL") && !itemAsal.includes("APPS") && !itemAsal.includes("WEB"));
    });

    return { prefix, pesananKategoriSama };
}

// =========================================================================
// 2. FORM GUARD & NAVIGATION CONTROLLER
// =========================================================================
function isFormDirty() {
    return cart.length > 0;
}

window.addEventListener('beforeunload', function (e) {
    if (isFormDirty()) {
        e.preventDefault();
        const msg = "Anda sedang memilih menu atau opsi pilihan pesanan. Yakin mau kembali/reload?";
        e.returnValue = msg;
        return msg;
    }
});

window.checkForm = function() {
    render();
};

document.addEventListener("DOMContentLoaded", () => {
    const asalSelectEl = document.getElementById('asal');
    if(asalSelectEl) {
        asalSelectEl.addEventListener('change', () => {
            toggleSched();
            render();
        });
    }
});

function initBackGuard() {
    if (window.history.state !== 'app-running') {
        window.history.pushState('app-running', null, '');
    }
}

window.addEventListener('popstate', async function (e) {
    if (isFormDirty()) {
        window.history.pushState('app-running', null, '');
        const result = await Swal.fire({
            title: 'Yakin mau kembali/reload?',
            text: 'Anda sedang melakukan pengisian menu atau opsi pesanan. Data inputan saat ini akan hilang.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#e74c3c',
            cancelButtonColor: '#6F4E37',
            confirmButtonText: 'Ya, Keluar',
            cancelButtonText: 'Batal'
        });

        if (result.isConfirmed) {
            resetFormTotal();
            window.history.go(-2);
        }
    } else {
        window.history.go(-1);
    }
});

function resetFormTotal() {
    cart = [];
    selectedPaymentMethod = '';
    
    const asalSelect = document.getElementById('asal');
    if (asalSelect) asalSelect.value = "Walk-in"; 
    
    const schedBox = document.getElementById('sched-box');
    if (schedBox) schedBox.style.display = 'none';

    const subCashlessBox = document.getElementById('sub-cashless-box');
    if (subCashlessBox) subCashlessBox.style.display = 'none';

    const cashlessPlatform = document.getElementById('cashless-platform');
    if (cashlessPlatform) cashlessPlatform.value = "";

    const cashBtn = document.getElementById('opt-cash');
    const cashlessBtn = document.getElementById('opt-cashless');
    if (cashBtn && cashlessBtn) {
        cashBtn.classList.remove('active-payment');
        cashBtn.removeAttribute('style');
    }
    
    document.querySelectorAll('.sub-platform-card').forEach(c => {
        c.classList.remove('active', 'sub-platform-active');
    });

    render();
}

// =========================================================================
// 3. MENU FILTERING & SYSTEM INITIALIZATION
// =========================================================================
function filterMenu() {
    const category = document.getElementById('category-filter').value;
    const container = document.getElementById('menu-container');
    const items = document.querySelectorAll('.menu-card');
    
    if (category !== "") {
        container.style.display = 'grid';
    }

    items.forEach(item => {
        if (category === 'semua') {
            item.style.display = 'block';
        } else {
            item.style.display = (item.getAttribute('data-category') === category) ? 'block' : 'none';
        }
    });
}

function start() {
    if (!globalAudioElement) {
        globalAudioElement = document.createElement('audio');
        globalAudioElement.style.display = 'none';
        document.body.appendChild(globalAudioElement);
    }
    
    globalAudioElement.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
    globalAudioElement.play()
        .then(() => console.log("Izin audio aktif."))
        .catch(e => console.log("Audio tertahan interaksi:", e));

    document.getElementById('login-screen').style.display = 'none';
    initBackGuard();
    
    setInterval(() => {
        updateStatusPesanan();
        if (typeof pantauPanggilan === 'function') pantauPanggilan();
    }, 2000);

    updateStatusPesanan();
}

// =========================================================================
// 4. CART & OPERATIONS CONTROLLER
// =========================================================================
function add(n, h) {
    let namaMenuBersih = String(n).trim();

    // 1. Ambil data stok
    let dataStok = JSON.parse(localStorage.getItem('cafe_fairuz_stok_bahan') || "[]");
    let itemStok = dataStok.find(item => item.nama.toLowerCase() === namaMenuBersih.toLowerCase());

    // 2. Cek apakah stok habis
    if (itemStok && itemStok.jumlah <= 0) {
        Swal.fire({
            title: 'Stok Habis!',
            text: 'Maaf, stok pesanan ini sudah habis.',
            icon: 'error',
            confirmButtonColor: '#6F4E37'
        });
        return; // Berhenti di sini
    }

    // 3. Jika stok aman, tambah ke keranjang
    let i = cart.find(x => x.n === namaMenuBersih);
    
    // Validasi tambahan: Cek agar tidak nambah jika qty di keranjang sudah sama dengan stok
    if (itemStok && i && i.q >= itemStok.jumlah) {
        Swal.fire({
            title: 'Stok Tidak Cukup!',
            text: 'Jumlah pesanan melebihi sisa stok.',
            icon: 'warning',
            confirmButtonColor: '#6F4E37'
        });
        return;
    }

    i ? i.q++ : cart.push({n: namaMenuBersih, h, q: 1});
    
    if(document.getElementById('error-msg')) document.getElementById('error-msg').style.display = 'none';
    render();
}

function kurangiStokSetelahBayar() {
    let dataStok = JSON.parse(localStorage.getItem('cafe_fairuz_stok_bahan') || "[]");
    
    // Kurangi stok berdasarkan isi keranjang
    cart.forEach(item => {
        let index = dataStok.findIndex(s => s.nama.toLowerCase() === item.n.toLowerCase());
        if (index !== -1) {
            dataStok[index].jumlah = Math.max(0, dataStok[index].jumlah - item.q);
        }
    });
    
    // Simpan kembali
    localStorage.setItem('cafe_fairuz_stok_bahan', JSON.stringify(dataStok));
    
    // Refresh tampilan
    if (typeof renderLiveStokKeMenu === 'function') {
        renderLiveStokKeMenu();
    }
}

function hitungEstimasiKeranjang() {
    if (cart.length === 0) return 0;
    
    const keywordMakanan = ['mie', 'nasi', 'kentang', 'roti', 'goreng', 'bakar', 'snack', 'ayam'];
    const keywordMinuman = ['kopi', 'teh', 'tea', 'jus', 'juice', 'matcha', 'latte', 'susu', 'aren', 'ice', 'chocho'];
    let totalQtyMakanan = 0, totalQtyMinuman = 0, totalQtyLainnya = 0;

    cart.forEach(item => {
        const namaBersih = item.n.toLowerCase().trim();
        if (keywordMakanan.some(keyword => namaBersih.includes(keyword))) {
            totalQtyMakanan += item.q;
        } else if (keywordMinuman.some(keyword => namaBersih.includes(keyword))) {
            totalQtyMinuman += item.q;
        } else {
            totalQtyLainnya += item.q;
        }
    });

    return (totalQtyMakanan * 6) + (totalQtyMinuman * 3) + (totalQtyLainnya * 4);
}

function toggleSched() {
    const asalSelect = document.getElementById('asal');
    const errorMsg = document.getElementById('error-msg');
    
    if (!asalSelect) return;

    if (cart.length === 0 && asalSelect.value !== "Walk-in" && asalSelect.value !== "") {
        if(errorMsg) {
            errorMsg.style.display = 'block';
            errorMsg.innerText = "Silakan pilih menu terlebih dahulu sebelum menentukan opsi pesanan!";
            errorMsg.classList.add('shake');
            setTimeout(() => errorMsg.classList.remove('shake'), 400);
        }
        asalSelect.value = "Walk-in"; 
        return;
    }
    
    if(errorMsg) errorMsg.style.display = 'none';
    if(document.getElementById('sched-box')) {
        const valLower = asalSelect.value.toLowerCase().trim();
        document.getElementById('sched-box').style.display = (valLower.includes('jadwal') || valLower.includes('web')) ? 'block' : 'none';
    }
}

// =========================================================================
// 6. PAYMENT SELECTION & GATEWAY MANAGEMENT
// =========================================================================
function selectPayment(method) {
    const errorMsg = document.getElementById('error-msg');
    
    if (cart.length === 0) {
        if (errorMsg) {
            errorMsg.innerText = "Silakan pilih menu terlebih dahulu!";
            errorMsg.style.display = 'block';
        }
        return; 
    }

    selectedPaymentMethod = method;
    if (errorMsg) errorMsg.style.display = 'none';

    const subCashlessBox = document.getElementById('sub-cashless-box');
    if (method === 'Cashless') {
        if (subCashlessBox) subCashlessBox.style.display = 'block';
        setSubPlatform('QRIS'); 
    } else {
        if (subCashlessBox) subCashlessBox.style.display = 'none';
        const platformInput = document.getElementById('cashless-platform');
        if (platformInput) platformInput.value = "";
    }
    render();
}

// =========================================================================
// 7. RENDERING ENGINE
// =========================================================================
function render() {
    let total = 0;
    const list = document.getElementById('cart-list');
    if(list) {
        list.innerHTML = cart.map(i => {
            total += (i.h * i.q);
            return `<div class="cart-item" style="display: flex; justify-content: space-between; align-items: center; width: 100%; box-sizing: border-box; margin-bottom: 5px;">
                <div class="item-info" style="flex: 1; min-width: 0; padding-right: 8px;">
                    <b style="word-break: break-word; font-size: 0.95rem;">${i.n}</b>
                    <span style="display: block; font-size: 0.85rem; color: #666;">Rp ${(i.h * i.q).toLocaleString()}</span>
                </div>
                <div class="qty-controls" style="display: flex; align-items: center; flex-shrink: 0;">
                    <button class="btn-qty" onclick="changeQty('${i.n}', -1)">−</button>
                    <span class="qty-val" style="margin: 0 8px; min-width: 20px; text-align: center;">${i.q}</span>
                    <button class="btn-qty" onclick="changeQty('${i.n}', 1)">+</button>
                </div>
            </div>`;
        }).join('');
    }
    
    const asalSelect = document.getElementById('asal');
    const asal = (asalSelect && asalSelect.value !== "") ? asalSelect.value : "Walk-in";
    
    let liveTip = dapatkanTipByAsal(asal); 

    if (list && cart.length > 0) {
        list.innerHTML += `
            <div style="margin: 10px 0; padding: 8px; background: #fdf6f2; border: 1px dashed #e7d8ce; border-radius: 8px; text-align: center;">
                <span style="font-size: 0.75rem; color: #6F4E37; font-weight: 600;">
                    💡 Tip Penyesuaian (${asal}): Rp ${liveTip.toLocaleString()}
                </span>
            </div>`;
    }

    let totalAkhirLayar = total + liveTip;
    if(document.getElementById('total-txt')) {
        document.getElementById('total-txt').innerText = "Rp " + totalAkhirLayar.toLocaleString();
    }
    
    const infoEstimasiBox = document.getElementById('info-estimasi-checkout');

    if (cart.length > 0) {
        let estMenit = hitungEstimasiKeranjang(); 

        if (infoEstimasiBox) {
            let waktuSiap = new Date();
            waktuSiap.setMinutes(waktuSiap.getMinutes() + estMenit);
            let jam = String(waktuSiap.getHours()).padStart(2, '0');
            let menit = String(waktuSiap.getMinutes()).padStart(2, '0');

            let teksMetodeInfo = '';
            if (selectedPaymentMethod === 'Cash') {
                teksMetodeInfo = `<div style="margin-top: 8px; color: #27ae60; font-weight: bold; font-size: 0.95rem; text-align: center; background: #e8f8f5; padding: 6px; border-radius: 6px;">💵 Anda membayar melalui Cash</div>`;
            } else if (selectedPaymentMethod === 'Cashless') {
                const platformTerpilih = document.getElementById('cashless-platform').value || "QRIS";
                teksMetodeInfo = `<div style="margin-top: 8px; color: #2980b9; font-weight: bold; font-size: 0.95rem; text-align: center; background: #ebf5fb; padding: 6px; border-radius: 6px;">💳 Anda membayar melalui Cashless (${platformTerpilih})</div>`;
            }

            infoEstimasiBox.innerHTML = `
                ⏳ Bisa diambil dalam <b>±${estMenit} Menit</b> <span style="font-size:0.85em; color:#7f8c8d;">(Disiapkan pukul ${jam}:${menit})</span>
                ${teksMetodeInfo}
            `;
            infoEstimasiBox.style.display = 'block';
        }
    } else {
        if (infoEstimasiBox) infoEstimasiBox.style.display = 'none';
    }

    const cashBtn = document.getElementById('opt-cash');
    const cashlessBtn = document.getElementById('opt-cashless');
    const isLocked = (cart.length === 0);

    if (cashBtn && cashlessBtn) {
        cashBtn.disabled = isLocked;
        cashlessBtn.disabled = isLocked;
        
        if (isLocked) {
            cashBtn.style.opacity = "0.5";
            cashlessBtn.style.opacity = "0.5";
            cashBtn.style.backgroundColor = '#ffffff';
            cashBtn.style.color = '#000000';
            cashlessBtn.style.backgroundColor = '#ffffff';
            cashlessBtn.style.color = '#000000';
            cashBtn.classList.remove('active-payment');
            cashlessBtn.classList.remove('active-payment');
        } else {
            cashBtn.style.opacity = "1";
            cashlessBtn.style.opacity = "1";
            
            if (selectedPaymentMethod === 'Cash') {
                cashBtn.classList.add('active-payment');
                cashBtn.style.backgroundColor = '#6F4E37';
                cashBtn.style.color = '#ffffff';
                
                cashlessBtn.classList.remove('active-payment');
                cashlessBtn.style.backgroundColor = '#ffffff';
                cashlessBtn.style.color = '#000000';
            } 
            else if (selectedPaymentMethod === 'Cashless') {
                cashlessBtn.classList.add('active-payment');
                cashlessBtn.style.backgroundColor = '#6F4E37';
                cashlessBtn.style.color = '#ffffff';
                
                cashBtn.classList.remove('active-payment');
                cashBtn.style.backgroundColor = '#ffffff';
                cashBtn.style.color = '#000000';
            } else {
                cashBtn.classList.remove('active-payment');
                cashlessBtn.classList.remove('active-payment');
                cashBtn.style.backgroundColor = '#ffffff';
                cashBtn.style.color = '#000000';
                cashlessBtn.style.backgroundColor = '#ffffff';
                cashlessBtn.style.color = '#000000';
            }
        }
    }
    
    const payButtonNode = document.getElementById('btn-pay') || document.querySelector('.btn-pay-container button');
    if(payButtonNode) {
        payButtonNode.disabled = (isLocked || selectedPaymentMethod === '');
    }
}

function setSubPlatform(platform) {
    const inputPlatform = document.getElementById('cashless-platform');
    if (inputPlatform) inputPlatform.value = platform;
    const cards = document.querySelectorAll('.sub-platform-card');
    cards.forEach(card => card.classList.remove('sub-platform-active'));
    const activeCard = document.getElementById(`platform-${platform.toLowerCase()}`);
    if (activeCard) activeCard.classList.add('sub-platform-active');
    render(); 
}

// =========================================================================
// 8. CUSTOM POPUP DIALOGS (SWEETALERT2 INTERFACE)
// =========================================================================
function tampilkanPopupPembayaran(orderId, shortId, method, platform) {
    const qrImageUrl = `/get_qr/${orderId}`;
    const isCashless = (method === 'Cashless');
    let qrModalAktif = true;

    const dataSesiQR = { orderId, shortId, method, platform };
    localStorage.setItem('active_qr_session', JSON.stringify(dataSesiQR));

    window.currentActivePopupOrderId = String(orderId).trim();

    function peringatanReloadBrowser(e) {
        if (!qrModalAktif) return;
        e.preventDefault();
        e.returnValue = "Yakin mau membatalkan pesanan?";
        return "Yakin mau membatalkan pesanan?";
    }

    function pencegahTombolBack(e) {
        if (!qrModalAktif) return;
        window.history.pushState('qr-active', null, '');
        if (typeof pemicuKonfirmasiBatal === 'function') pemicuKonfirmasiBatal();
    }

    window.addEventListener('beforeunload', peringatanReloadBrowser);
    window.history.pushState('qr-active', null, '');
    window.addEventListener('popstate', pencegahTombolBack);

    window.hancurkanGuardModal = function() {
        qrModalAktif = false;
        window.currentActivePopupOrderId = null; 
        window.removeEventListener('beforeunload', peringatanReloadBrowser);
        window.removeEventListener('popstate', pencegahTombolBack);
        window.isFormDirty = function() { return false; }; 
    };

    window.tanganiKembaliKeWebAsli = function(event) {
        if(event) event.preventDefault();
        window.hancurkanGuardModal();
        try {
            window.history.go(-1); 
        } catch(e){}
        setTimeout(() => {
            window.location.href = window.location.origin + '/';
        }, 50);
    };

    function bukaModalQRUtama() {
        let nomorBersih = String(shortId).replace('#', '');

        Swal.fire({
            title: `Pesanan ${nomorBersih}`,
            width: '90%',
            customClass: {
                popup: 'responsive-swal-popup'
            },
            html: `
    <div style="text-align:center; font-family:sans-serif; color: #333333; width: 100%; max-width: 400px; margin: 0 auto; box-sizing: border-box;">
        <p style="margin-bottom: 15px; font-size: 1.1em; color: #333333;">
            Status: <b style="color: #e67e22;">Sedang Diverifikasi Kasir</b>
        </p>

        ${isCashless ? 
            `<div style="margin: 10px auto; width: 100%;">
                <img src="${qrImageUrl}" style="width: 80%; height: auto; max-width: 200px; border: 2px solid #ddd; padding: 5px; border-radius: 5px; box-sizing: border-box;">
                <p style="margin-top: 10px; color:#555555; font-weight: bold; font-size: 0.95rem;">Scan QRIS ${platform}</p>
                <p style="font-size: 0.8rem; color:#7f8c8d; margin-top:5px;">Saran: pakai 1 device.</p>
            </div>` 
            : 
            `<div style="margin: 10px 0; color: #333333;">
                <h3 style="font-size: 1.25rem; margin-bottom: 10px;">Silakan bayar di kasir</h3>
                <p style="color: #555555; font-size: 1rem; line-height: 1.4; padding: 0 10px;">
                    Sebutkan nomor antrean <b style="color: #6F4E37; font-size: 1.15rem;">${nomorBersih}</b> kepada Petugas Kasir.
                </p>
                <button onclick="window.tanganiKembaliKeWebAsli(event);" 
                        style="margin-top: 20px; padding: 12px 20px; background-color: #6F4E37; color: white; border: none; border-radius: 8px; font-weight: 600; cursor: pointer; width: 90%; font-size: 0.95rem;">
                    ⬅ Kembali
                </button>
            </div>`
        }
    </div>
`,
            showConfirmButton: false,
            allowOutsideClick: false, 
            didOpen: () => {
                const popupContainer = Swal.getContainer();
                popupContainer.addEventListener('click', (e) => {
                    if (e.target === popupContainer) {
                        if (typeof pemicuKonfirmasiBatal === 'function') pemicuKonfirmasiBatal();
                    }
                });
            }
        });
    }
    bukaModalQRUtama();
}

// =========================================================================
// 9. SUBMIT CHECKOUT TRANSACTION ENGINE
// =========================================================================
async function pay() {
    const btn = document.getElementById('btn-pay') || document.querySelector('.btn-pay-container button');
    if (!cart || cart.length === 0) return;
    
    const asalSelect = document.getElementById('asal');
    const asal = (asalSelect && asalSelect.value !== "") ? asalSelect.value : "Walk-in";
    
    if (btn) {
        btn.disabled = true;
        btn.innerText = "MEMPROSES...";
    }

    let platformTerpilih = (selectedPaymentMethod === 'Cashless') ? (document.getElementById('cashless-platform').value || "QRIS") : "Cash";
    
    let tip = dapatkanTipByAsal(asal); 
    let subTotalMenu = cart.reduce((sum, item) => sum + (item.h * item.q), 0);

    // FIX: Kirim objek array berstruktur utuh, bukan string gabungan, agar admin tidak error/crash
    const payload = { 
        items: cart.map(i => ({
            nama: i.n,
            qty: i.q,
            harga: i.h
        })), 
        asal: asal, 
        pembayaran: selectedPaymentMethod === 'Cashless' ? `Cashless (${platformTerpilih})` : 'Cash',
        metode_pembayaran: selectedPaymentMethod,
        platform_digital: platformTerpilih,
        total: subTotalMenu + tip, 
        status: "Belum Bayar",
        waktu: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
    };

    try {
        // FIX: Sesuaikan endpoint pendaftaran pesanan ke backend (/order atau /checkout)
        const res = await fetch('/order', { 
            method: 'POST', 
            headers: {'Content-Type': 'application/json'}, 
            body: JSON.stringify(payload) 
        });
        
        let result = await res.json();
        
        // Jembatan toleransi jika respons backend mengembalikan struktur field berbeda
        if (result.success || result.status === 'success' || result.order_id || result.id) {
            const orderIdSistem = result.order_id || result.id;

            myOrderIds.push(String(orderIdSistem).trim());
            localStorage.setItem('my_orders', JSON.stringify(myOrderIds));
            
            const monitorRes = await fetch('/monitor');
            const monitorData = await monitorRes.json();
            const semuaPesananGlobal = [...(monitorData.belum_bayar || []), ...(monitorData.antrian || []), ...(monitorData.selesai || [])];
            semuaPesananGlobal.sort((a, b) => parseInt(a.id) - parseInt(b.id));

            const { prefix, pesananKategoriSama } = dapatkanPrefixDanFilter(asal, semuaPesananGlobal);

            let indexUrutMurni = pesananKategoriSama.findIndex(item => String(item.id) === String(orderIdSistem));
            let nomorAntrianUrut = (indexUrutMurni !== -1) ? (indexUrutMurni + 1) : (pesananKategoriSama.length + 1);
            let shortIdTampil = `#${prefix}${String(nomorAntrianUrut).padStart(3, '0')}`;

            cart = [];
            selectedPaymentMethod = '';
            render();
            
            tampilkanPopupPembayaran(orderIdSistem, shortIdTampil, payload.pembayaran.includes('Cashless') ? 'Cashless' : 'Cash', platformTerpilih);
            updateStatusPesanan();
        } else {
            Swal.fire("Gagal", result.message || "Terjadi kesalahan sistem.", "error");
        }
    } catch (e) {
        console.error("Gagal melakukan checkout, mencoba alternatif endpoint fallback...", e);
        
        // FALLBACK: Mencoba endpoint cadangan /checkout jika backend Anda menggunakan routing lama
        try {
            const resAlternative = await fetch('/checkout', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    item: cart.map(i => `${i.q} ${i.n}`).join(', '),
                    asal: asal,
                    pembayaran: selectedPaymentMethod === 'Cashless' ? `Cashless (${platformTerpilih})` : 'Cash',
                    total: subTotalMenu + tip,
                    waktu: payload.waktu
                })
            });
            const altResult = await resAlternative.json();
            if(altResult.status === 'success' || altResult.id) {
                const altId = altResult.id;
                myOrderIds.push(String(altId).trim());
                localStorage.setItem('my_orders', JSON.stringify(myOrderIds));
                cart = [];
                selectedPaymentMethod = '';
                render();
                tampilkanPopupPembayaran(altId, `#W${String(altId).padStart(3, '0')}`, payload.pembayaran.includes('Cashless') ? 'Cashless' : 'Cash', platformTerpilih);
                updateStatusPesanan();
                return;
            }
        } catch(errAlt){}
        
        Swal.fire("Error", "Gagal terhubung ke server kasir.", "error");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = "KONFIRMASI PESANAN";
        }
    }
}

// =========================================================================
// 10. STATUS MONITORING & PERSISTENT COUNTDOWN (FIXED BUG TIMER AKHIR)
// =========================================================================
function startLiveCountdown(orderId, totalDetik) {
    let idStr = String(orderId);
    if (activeCountdowns[idStr]) return;
    
    let storageKey = `countdown_endtime_${idStr}`;
    let targetEndTime = localStorage.getItem(storageKey);
    
    if (!targetEndTime) {
        targetEndTime = Date.now() + (totalDetik * 1000);
        localStorage.setItem(storageKey, targetEndTime);
    } else {
        targetEndTime = parseInt(targetEndTime, 10);
    }

    function perbaruiTeks() {
        const targetSekarang = document.getElementById(`countdown-box-${idStr}`);
        const labelStatus = document.getElementById(`status-label-${idStr}`);
        
        if (!targetSekarang) { 
            clearInterval(activeCountdowns[idStr]); 
            delete activeCountdowns[idStr]; 
            return; 
        }

        let sisaMiliDetik = targetEndTime - Date.now();
        let sisaDetikTerhitung = Math.ceil(sisaMiliDetik / 1000);

        if (sisaDetikTerhitung <= 0) {
            targetSekarang.innerHTML = `⏳ Estimasi Masak: <b style="color: #27ae60;">Selesai</b>`;
            if (labelStatus) {
                labelStatus.innerHTML = `DIPANGGIL`;
                labelStatus.style.color = '#27ae60';
            }
            clearInterval(activeCountdowns[idStr]);
            delete activeCountdowns[idStr];
            localStorage.removeItem(storageKey); 
            return;
        }
        
        const m = Math.floor(sisaDetikTerhitung / 60);
        const s = sisaDetikTerhitung % 60;
        
        const formattedMenit = String(m).padStart(2, '0');
        const formattedDetik = String(s).padStart(2, '0');
        const formatted = `${formattedMenit}:${formattedDetik}`;
        
        targetSekarang.innerHTML = `⏳ Estimasi Masak: <b style="color: #e67e22;">${formatted}</b>`;
    }
    
    perbaruiTeks();
    activeCountdowns[idStr] = setInterval(perbaruiTeks, 1000);
}

function tampilkanNotaDetailLokal(shortId, asal, pembayaran, total) {
    Swal.fire({
        title: '🧾 NOTA PEMBAYARAN DIGITAL',
        width: '90%', 
        confirmButtonText: 'Tutup Nota',
        confirmButtonColor: '#6F4E37',
        allowOutsideClick: true,
        customClass: {
            popup: 'animated fadeIn border-radius-custom responsive-swal-popup'
        },
        html: `
    <div style="text-align: left; font-family: 'Poppins', sans-serif; background: #ffffff; padding: 20px; border-radius: 16px; border: 1px solid #eee; box-shadow: 0 10px 25px rgba(0,0,0,0.05); color: #4a4a4a; line-height: 1.5; box-sizing: border-box; width: 100%; max-width: 400px; margin: 0 auto;">
        
        <div style="text-align: center; border-bottom: 2px dashed #d3c4b4; padding-bottom: 15px; margin-bottom: 20px;">
            <h3 style="margin: 0; color: #6f4e37; font-weight: 800; font-size: 1.4rem; letter-spacing: 1px;">CAFE FAIRUZ</h3>
            <span style="font-size: 0.75rem; color: #8a8a8a; text-transform: uppercase; letter-spacing: 1px;">Nota Transaksi</span>
        </div>

        <div style="display: flex; flex-direction: column; gap: 12px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #888; font-size: 0.9rem;">ID Pesanan</span>
                <span style="font-weight: 700; color: #2c3e50; font-size: 0.95rem;">${shortId}</span>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #888; font-size: 0.9rem;">Asal Pesanan</span>
                <span style="font-weight: 600; color: #2c3e50; font-size: 0.95rem;">${asal}</span>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #888; font-size: 0.9rem;">Metode Bayar</span>
                <span style="font-weight: 600; color: #2c3e50; font-size: 0.95rem;">${pembayaran}</span>
            </div>
        </div>

        <div style="border-top: 2px dashed #e0e0e0; margin-top: 20px; padding-top: 20px; display: flex; justify-content: space-between; align-items: center;">
            <span style="font-weight: 700; color: #2c3e50; font-size: 1rem;">TOTAL BAYAR</span>
            <span style="color: #6f4e37; font-weight: 800; font-size: 1.25rem;">Rp ${parseInt(total).toLocaleString('id-ID')}</span>
        </div>

        <div style="margin-top: 25px; text-align: center; font-size: 0.8rem; color: #95a5a6; padding-top: 15px; border-top: 1px solid #f9f9f9;">
            Tunjukkan nomor antrean <b style="color: #6f4e37; font-size: 0.9rem;">${shortId}</b> ke kasir.<br>Terima kasih!
        </div>
    </div>
`
    });
}

async function updateStatusPesanan() {
    if (myOrderIds.length === 0) return;
    try {
        const res = await fetch('/monitor');
        if (!res.ok) return;
        const data = await res.json();
        
        const belumBayar = data.belum_bayar || [];
        const antrian = data.antrian || [];
        const selesai = data.selesai || [];
        
        const semuaPesananGlobal = [...belumBayar, ...antrian, ...selesai];
        semuaPesananGlobal.sort((a, b) => parseInt(a.id) - parseInt(b.id));
        
        const mapIdCustomDinamis = {};

        semuaPesananGlobal.forEach(o => {
            const { prefix, pesananKategoriSama } = dapatkanPrefixDanFilter(o.asal || "Walk-in", semuaPesananGlobal);
            let indexUrutMurni = pesananKategoriSama.findIndex(item => String(item.id) === String(o.id));
            let nomorAntrianUrut = (indexUrutMurni !== -1) ? (indexUrutMurni + 1) : (pesananKategoriSama.length + 1);
            mapIdCustomDinamis[String(o.id)] = `${prefix}${String(nomorAntrianUrut).padStart(3, '0')}`;
        });
        
        const pesananSaya = semuaPesananGlobal.filter(o => myOrderIds.includes(String(o.id).trim()));
        const statusContainer = document.getElementById('order-status-container');
        const waitingContainer = document.getElementById('waiting-list-container');
        const listIdSelesaiServer = new Set(selesai.map(o => String(o.id)));

        let kontenStatusUtama = `
            <div style="text-align: center; margin-top: 10px; margin-bottom: 20px;">
                <h2 style="font-family: 'Poppins', sans-serif; color: #6F4E37; font-weight: 600; letter-spacing: 1px; font-size: 1.1rem; text-transform: uppercase; margin: 0;">
                    STATUS PESANAN ANDA
                </h2>
            </div>
        `;

        let kontenWaitingList = `
            <div style="text-align: center; margin-top: 10px; margin-bottom: 20px;">
                <h2 style="font-family: 'Poppins', sans-serif; color: #e67e22; font-weight: 600; letter-spacing: 1px; font-size: 1.1rem; text-transform: uppercase; margin: 0;">
                    WAITING LIST
                </h2>
            </div>
        `;

        let adaStatusUtama = false;
        let adaWaitingList = false;

        pesananSaya.forEach(o => {
            let statusDisplay = o.status;
            let statusColor = '#6F4E37';
            let currentStatusClean = String(o.status).toUpperCase().trim();
            
            let isSelesaiOrDipanggil = currentStatusClean === 'SELESAI' || currentStatusClean === 'DIPANGGIL' || listIdSelesaiServer.has(String(o.id));
            let isWaitingList = currentStatusClean === 'BELUM BAYAR' || currentStatusClean.includes('KONFIRMASI') || currentStatusClean.includes('KASIR');
            let isSedangDiproses = currentStatusClean.includes('PROSES') || currentStatusClean.includes('MASAK');

            if (!isWaitingList) {
                localStorage.setItem(`riwayat_scanned_otomatis_${o.id}`, "true");
            }
            let checkRiwayatScan = localStorage.getItem(`riwayat_scanned_otomatis_${o.id}`) === "true";

            if (window.currentActivePopupOrderId && window.currentActivePopupOrderId === String(o.id).trim()) {
                if (!isWaitingList) {
                    window.hancurkanGuardModal(); 
                    Swal.close(); 

                    Swal.fire({
                        icon: 'success',
                        title: 'Scan QR Code Berhasil',
                        text: 'Terimakasih anda sudah scan qrcode, tunggu verifikasi kasir',
                        timer: 4000,
                        showConfirmButton: false,
                        width: '90%',
                        customClass: { popup: 'responsive-swal-popup' }
                    });
                }
            }

            let teksWaktuTunggu = `⏳ Estimasi Masak: Menghitung...`;
            let infoPembayaran = o.pembayaran || "Cash"; 
            let isMetodeCashless = infoPembayaran.toLowerCase().includes('cashless');

            if (isWaitingList) {
                statusDisplay = 'Sedang Diverifikasi Kasir';
                statusColor = '#e67e22'; 

                if (isMetodeCashless) {
                    if (checkRiwayatScan) {
                        teksWaktuTunggu = `⏳ Terimakasih anda sudah scan qrcode, tunggu verifikasi kasir`;
                    } else {
                        teksWaktuTunggu = `⏳ Menunggu Pembayaran / Scan QR`;
                    }
                } else {
                    teksWaktuTunggu = `⏳ Mohon tunggu verifikasi / pembayaran di Kasir`;
                }
            } else if (isSedangDiproses) {
                statusDisplay = 'Sedang Diproses';
                statusColor = '#3498db'; 
            }
            
            if (isSelesaiOrDipanggil) {
                statusDisplay = 'DIPANGGIL';
                statusColor = '#27ae60'; 
                teksWaktuTunggu = `⏳ Estimasi Masak: <b style="color: #27ae60;">Selesai</b>`;
            }
            
            let asalLabel = o.asal || "Walk In";
            let shortId = mapIdCustomDinamis[String(o.id)] ? mapIdCustomDinamis[String(o.id)] : `W${String(o.id).padStart(3, '0')}`;
            let ikonPembayaran = isMetodeCashless ? '💳' : '💵';
            let totalBayarMurni = o.total || 0;

            let areaPembayaranHTML = '';
            if (isWaitingList) {
                areaPembayaranHTML = `
                    <div class="pay-btn-wrapper" style="margin-top: 12px; padding-top: 10px; border-top: 1px dashed #e2e8f0; width: 100%; display: flex; flex-direction: column; gap: 8px;">
                        <button onclick="tampilkanNotaDetailLokal('${shortId}', '${asalLabel}', '${infoPembayaran}', '${totalBayarMurni}')" 
                           style="background: #6F4E37; color: white; border: none; font-size: 0.85rem; padding: 11px 12px; border-radius: 8px; font-weight: bold; width: 100%; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 2px 4px rgba(111, 78, 55, 0.2); font-family: 'Poppins', sans-serif;">
                           🧾 Buka Halaman Pembayaran
                        </button>
                        <button onclick="batalkanPesananPelanggan('${o.id}')" 
                           style="background: #e74c3c; color: white; border: none; font-size: 0.85rem; padding: 10px 12px; border-radius: 8px; font-weight: bold; width: 100%; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 2px 4px rgba(231, 76, 60, 0.2); font-family: 'Poppins', sans-serif;">
                           ❌ Batalkan Pesanan
                        </button>
                    </div>
                `;
            }

            let daftarMenuHTML = "";
if (o.items && Array.isArray(o.items)) {
    daftarMenuHTML = o.items.map(item => `
        <div style="font-size: 0.8rem; color: #444; margin-bottom: 2px;">
            • <b>${item.q || item.qty}x</b> ${item.n || item.nama}
        </div>
    `).join('');
}

           let cardHTML = `
<div class="q-card-customer-custom" data-id="${o.id}" style="margin-bottom: 12px; display: flex; flex-direction: column; background: #ffffff; border-radius: 16px; padding: 15px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); width: 100%; box-sizing: border-box;">
    <div style="display: flex; justify-content: space-between; width: 100%; gap: 8px;">
        <div class="q-info-customer-box" style="flex: 1; min-width: 0;">
            <div style="font-size: 0.8rem; color: #888888; font-weight: 600; margin-bottom: 2px;">
                Asal: <span style="color: #6F4E37;">${asalLabel}</span>
            </div>
            <div style="font-size: 0.8rem; color: #555; font-weight: 500; margin-bottom: 4px;">
                Bayar: <span>${ikonPembayaran} ${infoPembayaran}</span>
            </div>
            
            <div style="margin: 6px 0; padding: 6px; background: #f9f9f9; border-radius: 8px;">
                ${daftarMenuHTML}
            </div>

            <div style="font-size: 0.85rem; margin-bottom: 4px; color: #333333; word-break: break-word;">
                Status: <span id="status-label-${o.id}" style="color: ${statusColor}; font-weight: bold;">${statusDisplay}</span>
            </div>
            <div id="countdown-box-${o.id}" data-sisa="${o.estimasi_kustom || 0}" style="font-size: 0.8rem; color: #666666;">
                ${teksWaktuTunggu}
            </div>
        </div>
        <div class="q-id-customer-circle" style="background-color: ${statusColor}; align-self: flex-start; flex-shrink: 0;">
            <span>${shortId.replace('#', '')}</span>
        </div>
    </div>
    ${areaPembayaranHTML}
</div>`;

            if (isWaitingList) {
                kontenWaitingList += cardHTML;
                adaWaitingList = true;
            } else {
                kontenStatusUtama += cardHTML;
                adaStatusUtama = true;
            }
        });

        if (waitingContainer) {
            waitingContainer.innerHTML = adaWaitingList ? kontenWaitingList : '';
            waitingContainer.style.display = adaWaitingList ? 'block' : 'none';
        }

        if (statusContainer) {
            statusContainer.innerHTML = adaStatusUtama ? kontenStatusUtama : '';
            statusContainer.style.display = adaStatusUtama ? 'block' : 'none';
        }

        pesananSaya.forEach(o => {
            let idStr = String(o.id);
            let currentStatusClean = String(o.status).toUpperCase().trim();
            let isSelesaiOrDipanggil = currentStatusClean === 'SELESAI' || currentStatusClean === 'DIPANGGIL' || listIdSelesaiServer.has(idStr);
            let isSedangDiproses = currentStatusClean.includes('PROSES') || currentStatusClean.includes('MASAK');

            if (isSelesaiOrDipanggil) {
                if (activeCountdowns[idStr]) {
                    clearInterval(activeCountdowns[idStr]);
                    delete activeCountdowns[idStr];
                }
                localStorage.removeItem(`countdown_endtime_${idStr}`);
            } else if (isSedangDiproses) {
                let estimasiMenit = parseInt(o.estimasi_kustom) || 0;
                let totalDetik = (estimasiMenit < 60) ? (estimasiMenit * 60) : estimasiMenit;
                if (totalDetik > 0) startLiveCountdown(o.id, totalDetik);
            }
        });
    } catch (e) { 
        console.error("Error split status pesanan:", e); 
    }
}

function toggleTampilanQrisLokal(orderId) {
    const targetBox = document.getElementById(`box-qris-${orderId}`);
    const targetBtn = document.getElementById(`btn-toggle-qris-${orderId}`);
    
    if (targetBox && targetBox.style.display === 'none') {
        targetBox.style.display = 'block';
        targetBtn.innerHTML = '❌ Tutup Rincian Pembayaran';
        targetBtn.style.backgroundColor = '#7f8c8d';
    } else if (targetBox) {
        targetBox.style.display = 'none';
        targetBtn.innerHTML = '💳 Buka Halaman Pembayaran / Scan QR';
        targetBtn.style.backgroundColor = '#e67e22';
    }
}

async function batalkanPesananPelanggan(orderId) {
    Swal.fire({
        title: 'Yakin mau membatalkan pesanan?',
        text: 'Jika dibatalkan, antrean Anda saat ini akan dihapus.',
        icon: 'warning',
        iconColor: '#f8bb86',
        showCancelButton: true,
        confirmButtonText: 'Ya, Batalkan',
        cancelButtonText: 'Tidak, Lanjutkan Pesanan',
        width: '90%',
        customClass: {
            popup: 'swal-custom-pembatalan-popup responsive-swal-popup',
            title: 'swal-custom-pembatalan-title',
            htmlContainer: 'swal-custom-pembatalan-text',
            confirmButton: 'swal-custom-btn-ya',
            cancelButton: 'swal-custom-btn-tidak'
        },
        buttonsStyling: false
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const res = await fetch(`/batal/${orderId}`, {
                    method: 'DELETE'
                });

                if (res.ok) {
                    Swal.fire({
                        icon: 'success',
                        title: 'Dibatalkan!',
                        text: 'Pesanan Anda telah berhasil dihapus.',
                        confirmButtonText: 'OK',
                        width: '90%',
                        customClass: { confirmButton: 'swal-custom-btn-tidak', popup: 'responsive-swal-popup' },
                        buttonsStyling: false
                    });
                    
                    localStorage.removeItem(`riwayat_scanned_otomatis_${orderId}`);
                    myOrderIds = myOrderIds.filter(id => String(id).trim() !== String(orderId).trim());
                    localStorage.setItem('my_orders', JSON.stringify(myOrderIds));
                    updateStatusPesanan();
                } else {
                    Swal.fire('Gagal', 'Gagal membatalkan pesanan. Silakan hubungi kasir.', 'error');
                }
            } catch (error) {
                console.error("Error pembatalan:", error);
                Swal.fire('Error', 'Terjadi kesalahan jaringan sistem.', 'error');
            }
        }
    });
}

function bukaFiturScannerKamera(orderId) {
    window.location.href = `/pay/${orderId}`;
}

function aksiBukaScannerMurni(orderId) {
    const tombolScanAsli = document.getElementById('btn-scan-qr-meja') || 
                           document.querySelector('.btn-scan') || 
                           document.querySelector('[id*=\"scan\"]') ||
                           Array.from(document.querySelectorAll('button')).find(el => el.textContent.toLowerCase().includes('scan'));
    
    if (tombolScanAsli) {
        tombolScanAsli.click(); 
    } else {
        if (typeof openScanner === 'function') {
            openScanner();
        } else if (typeof startScan === 'function') {
            startScan();
        } else {
            window.location.href = `/pay/${orderId}`;
        }
    }
}

function startLiveCheckNota(orderId) {
    if (!orderId) return;

    if (typeof loadDetailNotaPembayaran === 'function') {
        loadDetailNotaPembayaran(orderId);
        setInterval(() => {
            loadDetailNotaPembayaran(orderId);
        }, 3000);
    }
}

// =========================================================================
// 11. ENGINE PANTAU PANGGILAN SUARA AI UNTUK HP PELANGGAN
// =========================================================================
async function pantauPanggilan() {
    try {
        const res = await fetch('/get_call');
        if (!res.ok) return;
        const data = await res.json();
        
        if (data && data.panggil_id && data.panggil_id !== "0") {
            let callId = String(data.panggil_id);
            
            if (myOrderIds.includes(callId)) {
                let timestampServer = data.updated_at || 0;
                
                if (timestampServer > lastCallTimestamp || terakhirDiputarId !== callId) {
                    if (diprosesPanggilanId === callId) return; 
                    diprosesPanggilanId = callId;

                    lastCallTimestamp = timestampServer;
                    terakhirDiputarId = callId;
                    
                    localStorage.setItem('last_call_time', lastCallTimestamp);
                    sessionStorage.setItem('last_played_voice_id', terakhirDiputarId);
                    
                    putarSuaraPanggilanPelanggan(callId);
                }
            }
        }
    } catch (err) {
        console.error("Gagal sinkronisasi pemicu panggilan audio:", err);
    }
}

function putarSuaraPanggilanPelanggan(orderId) {
    if (audioSedangBerputar) {
        return;
    }
    
    audioSedangBerputar = true;

    if (!globalAudioElement) {
        globalAudioElement = document.createElement('audio');
        document.body.appendChild(globalAudioElement);
    }
    
    globalAudioElement.src = `/get_audio/${orderId}?t=${Date.now()}`;
    globalAudioElement.currentTime = 0;
    
    globalAudioElement.onended = function() {
        audioSedangBerputar = false;
    };
    
    globalAudioElement.play()
        .then(() => {
            console.log(`🔊 Sukses memutar panggilan AI untuk nomor pesanan: ${orderId}`);
            diprosesPanggilanId = null; 
            if ("Notification" in window && Notification.permission === "granted") {
                new Notification("Pesanan Siap Ambil!", {
                    body: "Silakan menuju ke konter pengambil meja Cafe Fairuz.",
                    icon: "/sources/logo.png"
                });
            }
        })
        .catch(err => {
            console.warn("Audio tertahan policy browser, memicu fallback SweetAlert2 klik:", err);
            diprosesPanggilanId = null; 
            
            Swal.fire({
                title: '🔊 PESANAN SELESAI!',
                text: 'Silakan ambil hidangan Anda di konter kasir.',
                icon: 'success',
                confirmButtonText: 'Dengarkan Panggilan',
                confirmButtonColor: '#6F4E37'
            }).then(() => {
                globalAudioElement.play()
                    .catch(e => console.log("Audio gagal total:", e))
                    .finally(() => {
                        audioSedangBerputar = false;
                    });
            });
        });
}