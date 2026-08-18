Jizerský parťák – Administrace V2.0 CLOUD TEST

Nově:
- Firebase Authentication: admin se musí přihlásit e-mailem a heslem.
- Oprávnění správce kontroluje dokument admins/{UID} ve Firestore.
- Zakázky, faktury, příjmy, výdaje, materiál, historie, číselné řady a nastavení se synchronizují do Cloud Firestore.
- Lokální úložiště zůstává pouze jako mezipaměť a pro migraci ze starší V1.5.
- Nová záložka Poptávky načítá formuláře ze zákaznického webu.
- Poptávka nedostane číslo zakázky, dokud ji ručně nepřijmeš.
- Přijetí vytvoří TEST-Z-... nebo Z-... podle aktuálního režimu.
- Odmítnutá poptávka nespotřebuje číslo zakázky.
- Fotografie poptávky se zobrazí v detailu.

Před testem přečti NASTAVENI_FIREBASE.txt.
