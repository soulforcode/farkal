# FarkAl

Aynı programın iki sürümünü karşılaştırır, yalnızca farklı ve eksik dosyaları bir bilgisayardan diğerine aktarır.
Dosyalar sunucuya yüklenmez; iki tarayıcı arasında doğrudan gider. Hesap gerekmez.

**Site:** https://soulforcode.github.io/farkal/

[English README](README.md)

Diller: Türkçe, İngilizce, İtalyanca, İspanyolca, Fransızca, Almanca, Portekizce. Site tarayıcının diliyle açılır,
sağ üstten değiştirilir. İki taraf farklı dil kullanabilir.

## Kullanım

**Güncel sürüm sendeyse (Gönderici):**

1. "Gönderici olarak başla"ya bas ve programın klasörünü seç.
2. Hazırlık bitince çıkan bağlantıyı veya kodu karşı tarafa gönder.
3. O bitirene kadar sayfayı açık tut.

**Eski sürüm sendeyse (İndirici):**

1. Gelen bağlantıyı aç ve kendi klasörünü seç.
2. "Bağlan ve karşılaştır"a bas. Değişmiş, yeni ve yalnızca sende olan dosyalar listelenir.
3. İstediklerini seçip indir, sonra ZIP paketini kaydet.
4. ZIP'in tamamını çıkar, programı kapat, `KUR.cmd` dosyasını aç ve eski klasörünü seç.

`KUR.cmd` dosyaları doğrular, eskileri klasörün içindeki `_farkal-backup` altına kopyalar ve yenileri yerine koyar.
Hiçbir dosyayı silmez. Yarıda hata olursa eski hâline döndürür. Klasör `Program Files` içindeyse
`KUR.cmd`'ye sağ tıklayıp "Yönetici olarak çalıştır"ı seç.

Güncellemede DLL yoksa Chrome ve Edge'de "Klasöre yerleştir" düğmesi de çıkar; o zaman ZIP gerekmez.

> DLL ve EXE dosyaları bilgisayarında program çalıştırabilir. Yalnızca güvendiğin kişiden al.
> Doğrulama, dosyanın yolda bozulmadığını gösterir; zararsız olduğunu göstermez.

## Bilmen gerekenler

- **Neden ZIP?** Chrome ve Edge, sitelerin klasöre DLL yazmasına izin vermez. `Program Files` ve `AppData`
  klasörlerine ise hiçbir dosya yazdırmaz.
- **Bazı ağlarda bağlanmaz.** Bazı şirket, okul ve mobil ağlar doğrudan bağlantıyı engeller. Dosyaları aktaracak ara
  sunucu (TURN) kullanılmaz. Böyle bir durumda başka bir ağ dene.
- **Disk alanı:** Dosyalar önce tarayıcının geçici alanına iner. ZIP, açılmış hâli ve yedekle birlikte bir süre inen
  boyutun birkaç katı yer gerekir.
- **Kullanımdaki DLL** değiştirilemez. `KUR.cmd` bunu baştan görür, dosyanın adını söyler ve hiçbir şeyi değiştirmez.
- **Windows uyarıları:** İnternetten inen dosya uyarısı çıkabilir. Antivirüs bir dosyayı silerse kurulum durur.

## Kim ne görür?

| Kim | Ne görür |
| --- | --- |
| Karşı taraf | IP adresini, paylaşılan dosyaların adlarını ve içeriğini |
| Eşleşme aktarıcıları (7 herkese açık Nostr sunucusu, `src/relays.ts`) | IP adresini, bağlanma zamanını ve şifreli kısa mesajları. Kodu, dosya adlarını ve dosyaları göremez |
| STUN (Cloudflare, Google) | IP adresini |
| Sitenin barındırıldığı yer (GitHub Pages) | IP adresini ve sayfanın açıldığını. Kod adresin `#` bölümünde olduğu için ona gitmez |

Aktarıcılar çalışmazsa iki sayfadaki "elle bağlan" bölümüyle hiç aktarıcı kullanmadan da bağlanılabilir.

## Geliştirme

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/ : herhangi bir statik barındırmaya konabilir (https gerekir)
npm test           # birim testleri ve Windows'ta kurulum betiği testleri
npm run test:e2e   # iki gerçek Chrome sekmesi; Edge için BROWSER=msedge
node e2e/live.mjs  # internetteki gerçek aktarıcılarla deneme (önce build)
```

- `src/core`: karşılaştırma, yol denetimi, kod ve ZIP
- `src/net`: eşleşme, WebRTC bağlantısı ve parça parça aktarım
- `src/fs`: klasör okuma, özet hesabı, geçici alan, klasöre yazma
- `src/install`: ZIP paketine konan kurulum betiği
- `src/i18n`: diller. Yeni dil için `tr.ts` çevrilir ve `index.ts` içindeki listeye eklenir; eksik metni derleyici söyler
