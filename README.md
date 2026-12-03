<p align="center"><img src="assets/icon.png" width="96" alt=""></p>
<h1 align="center">HMC Draft</h1>
<p align="center">League of Legends için Porofessor benzeri yardımcı: herkesin rankı ve son maçları, u.gg rünleri, counter ve yasak önerisi, maç sonu özeti.</p>

## Ne yapar?

- **Şampiyon seçimi:** Takım arkadaşlarının rankı, Peak rankı, son maçları ve şampiyon istatistikleri; orijinal yükleme ekranı çerçeveleriyle kartlar.
- **Rünler ve dizilim (u.gg):** Bu yamanın en popüler rün sayfası, senin en çok kullandığın sayfa, eşya dizilimi ve yetenek sırası. Tek tuşla ya da kilitleyince otomatik olarak istemciye aktarılır.
- **Counter ve eşleşme:** Rakip bir şampiyon kilitleyince senin rolünde ona karşı en iyi seçimler; seçtiğin şampiyonun koridor rakibine karşı kazanma oranı.
- **Yasak önerisi:** Senin şampiyon havuzuna karşı en güçlü, sık görülen rakipler.
- **Maç içi HUD (F7):** 10 oyuncunun rankı, son maçları, ana rünü, etiketleri (smurf, seri, main…) ve takım analizi.
- **Maç sonu özeti:** Skor tablosu, kendi istatistiklerin ve maçın olayları.
- **Profil arama:** İsim#TAG ile herhangi bir oyuncunun profili.

API anahtarı gerekmez: bilgiler bilgisayarındaki LoL istemcisinden okunur. Oyunun belleğine dokunmaz; Riot'un yasakladığı özellikler (rakip büyü/ulti sayaçları, orman zamanlayıcıları vb.) yoktur. Dereceli seçimde Riot'un gizlediği takım arkadaşı isimleri gizli kalır.

## Kurulum

1. [Son sürüm](../../releases/latest) sayfasından `.zip` dosyasını indir ve çıkar.
2. İçindeki `HMC-Draft.exe` dosyasını çalıştır. Uygulama kendini bilgisayarına kurar (`%LOCALAPPDATA%\Programs\HMC Draft`), masaüstüne ve Başlat menüsüne kısayol ekler, ardından indirdiğin klasörü silmeyi teklif eder.
3. Bundan sonra masaüstündeki **HMC Draft** kısayoluyla açarsın. Yeni sürüm çıkınca uygulama kendisi indirir; **Ayarlar → Güncelle ve yeniden başlat** demen yeterli.
4. Kaldırmak için: Windows **Ayarlar → Uygulamalar** listesinden ya da uygulamanın **Ayarlar** panelinden.

Kurmadan, klasörden çalıştırmak istersen exe'nin yanına `tasinabilir.txt` adlı boş bir dosya koy.

Kısayollar: **F7** HUD aç/kapat · **F8** sonraki sayfa · **Shift+F8** önceki sayfa. Ayarlar uygulamadaki dişli tuşunda.

> HUD'un oyunun üstünde görünmesi için LoL'ü **Kenarlıksız** ya da **Pencereli** modda oyna.

> Uygulama kod imzalı değildir. Windows 11'de **Akıllı Uygulama Denetimi** açıksa Windows uygulamayı engelleyebilir.

## Geliştirme

```bash
npm install
npm start               # normal
npm run mock            # örnek maç verisiyle HUD
npx electron . --mock-secim   # örnek şampiyon seçimi
npm run dist            # Windows klasörü (dist/win-unpacked)
```

Veri kaynakları: LoL istemcisi (LCU), Riot Live Client Data API, Data Dragon, CommunityDragon, u.gg.

---

HMC Draft isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
