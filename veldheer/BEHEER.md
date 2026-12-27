# Beheerder instellen

Alleen wie is ingelogd als beheerder kan online spellen stopzetten, hervatten en verwijderen.
Dat wordt afgedwongen door de regels in Firebase, dus doe deze stappen één keer, **in deze volgorde**.

Open <https://console.firebase.google.com> en kies het project **veldheer-b2264**.

1. **Inloggen met wachtwoord aanzetten.** Authentication → Sign-in method → Email/Password → aanzetten.
   Laat *Anonymous* ook aan staan: daarmee spelen de gewone spelers.
2. **Beheerder maken.** Authentication → Users → Add user.
   - Email: `admin@veldheer-b2264.firebaseapp.com` (precies zo; Firebase wil een e-mailadres, in het spel is de gebruikersnaam gewoon `admin`)
   - Password: kies een lang wachtwoord. Zet het nooit in deze openbare repository.
3. **Regels bijwerken.** Realtime Database → Rules. Bewaar eerst een kopie van de huidige regels,
   vervang alles door de inhoud van [`database.rules.json`](database.rules.json) en klik op Publish.

Inloggen doe je in Veldheer via **Beheer**, onderaan het startscherm, met `admin` en je wachtwoord.
Iedereen die dit wachtwoord kent, kan inloggen. Je blijft ingelogd op dat toestel tot je op Uitloggen tikt.

Wachtwoord vergeten of wijzigen: verwijder de gebruiker onder Users en maak hem meteen opnieuw aan (stap 2).
