# Winkelprijzen in Shopy 1.18

## Winkels van je familie

De beheerder kiest bij **Instellingen → Favoriete winkels** de ketens waar jullie boodschappen doen. Iedereen in de familie kan daarna kastickets en rekprijzen invoeren voor deze winkels.

Voor SPAR Colruyt Group kun je ook één vestiging kiezen. Typ minstens twee letters van de plaats of de winkelnaam. Tik op een van de vijf suggesties en daarna op **Favorieten opslaan**. Gebruik **Wijzigen** om een andere vestiging te zoeken of de keuze te wissen. De zoekopdracht blijft op je toestel.

Zonder vestiging bewaart de app prijzen per keten. Bij een andere vestiging of een wijziging van de favorieten blijft de eerdere geschiedenis bewaard. Ze verschijnt weer zodra je dezelfde selectie maakt.

## Een kasticket toevoegen

1. Tik online op **Ticket** op de boodschappenlijst of kies **Prijzen → Kasticket toevoegen**. Kies een foto of maak er een via de fotokiezer van je telefoon. Het toestel moet de afbeelding kunnen openen. De limiet is 20 MB.
2. Controleer winkel, vestiging en datum. Bij een herkende keten stelt Shopy de favoriete winkel van die keten voor. De foto bewijst op zichzelf niet dat je in de gekozen vestiging was.
3. Kijk de regels na. Moeilijk leesbare bedragen en herkende hoeveelheden vragen extra aandacht en staan standaard uit. Pas de prijs aan naar één verpakking en vink de regel aan. Markeer kortingen als actieprijs. Ontbreekt er iets, kies dan **Regel toevoegen**.
4. Kies **Prijzen bewaren** om de aangevinkte regels samen te bewaren. Dat kan voor maximaal 100 regels per keer. Dubbele identieke regels op dezelfde dag tellen als één prijswaarneming. De uitgaven in je budget blijven gelijk.

De app probeert lokale schaduwen te verminderen, tekst recht te zetten en zo nodig de foto nogmaals uit te lezen. Kies **Foto bekijken** om de bedragen te controleren. Bij een omgekeerde leesrichting kun je **180° draaien** proberen. Bij een afgesneden of erg onscherpe bon helpt een nieuwe foto. Zorg dat ook de rechterrand met de prijzen zichtbaar is.

## Prijzen op de boodschappenlijst

Open **Prijzen** voor het overzicht. Bij meerdere favorieten kies je bovenaan de winkel. Onder **Invoeren** kun je ook één prijs met de hand invoeren. Bij een fout kun je de regel uit het overzicht verwijderen en opnieuw invoeren.

Via **Barcode** kun je per regel de verpakking scannen of de code overtypen. Zonder barcode kun je de prijs wel bewaren en opzoeken onder **Overzicht**.

**Folder** is beschikbaar voor ALDI en SPAR Colruyt Group. Zoek een product en controleer verpakking, actievoorwaarden en einddatum. **+ Lijst** neemt de productnaam mee. De prijs blijft leeg.

## Wat zie je bij Scan?

- De nieuwste gewone prijs per gekozen winkel en barcode krijgt voorrang tot en met 30 dagen na de waarneming. Bij een gelijke datum telt het kasticket eerst. Bij een gelijke bron en datum wint de laatst ingevoerde prijs. Dit is een schatting.
- Een recent afgevinkt product op de huidige lijst geeft een tweede aanwijzing. Dat bedrag geldt voor de volledige hoeveelheid. Bij een eerdere lijstregel voor bijvoorbeeld twee liter kan je de prijs per verpakking niet met één tik overnemen.
- **Product en prijzen zoeken** toont afzonderlijk publieke acties en eerdere meldingen. De algemene folder heeft geen betrouwbare barcodekoppeling. Een gelijkaardige naam volstaat niet om de prijs van een product te bepalen.
- Oudere prijzen en kortingen blijven in de geschiedenis. De app haalt de laatste 300 waarnemingen van alle favoriete winkels samen op. Alleen afgevinkte lijstproducten met een prijs tellen mee voor het gezinsbudget.

## Bronnen en privacy

De [winkelgids van SPAR Colruyt Group](https://www.mijnspar.be/winkels) levert vestigingen via de [sitemap](https://www.mijnspar.be/sitemap.xml). De namen zijn afgeleid van de webadressen. De folders gebruiken de publieke productlijsten van PrijsProfeet voor [SPAR](https://www.prijsprofeet.be/api/v1/products?retailer=spar_be&page_size=100&page=1) en [ALDI](https://www.prijsprofeet.be/api/v1/products?retailer=aldi_be&page_size=100&page=1) met een filter op de bron, euro, actieve status en geldigheidsperiode. Zie ook de [API-voorwaarden](https://www.prijsprofeet.be/api-voorwaarden). Er is geen koppeling met de kassa of de live rekprijzen van een filiaal.

De server hergebruikt de winkelgids maximaal twaalf uur en de folder maximaal vier uur, uiterlijk tot de volgende Belgische kalenderdag. Deze opvragingen bevatten geen specifieke vestiging, ticket of zoektekst. De bestaande publieke barcodezoekfunctie verstuurt de barcode pas wanneer je daarop drukt.

De foto en de herkende tekst worden op het toestel verwerkt met Tesseract.js. Het Nederlandse taalmodel en de herkenningssoftware komen van de eigen app. Alleen de prijsregels die je bevestigt worden als gezinsgegevens bewaard. Gebruik een scherpe foto met voldoende contrast. Controleer vooral gewichten, losse kortingsregels en aantallen.
