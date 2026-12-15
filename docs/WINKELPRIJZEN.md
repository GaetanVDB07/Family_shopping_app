# Winkelprijzen in Shopy 1.17

## Winkels van je familie

De beheerder kiest bij **Instellingen → Favoriete winkels** de ketens waar jullie boodschappen doen. Iedereen in de familie kan daarna kastickets en rekprijzen invoeren voor deze winkels.

Voor SPAR Colruyt Group kun je ook één vestiging kiezen. Typ minstens twee letters van de plaats of de winkelnaam. Tik op een van de vijf suggesties en daarna op **Favorieten opslaan**. Gebruik **Wijzigen** om een andere vestiging te zoeken of de keuze te wissen. De zoekopdracht blijft op je toestel.

Zonder vestiging bewaart de app prijzen per keten. Bij een andere vestiging of een wijziging van de favorieten blijft de eerdere geschiedenis bewaard. Ze verschijnt weer zodra je dezelfde selectie maakt.

## Prijzen op de boodschappenlijst

1. Open **Prijzen**. Bij één favoriet zie je meteen die winkel. Bij meerdere favorieten kies je bovenaan de winkel.
2. Kies **Invoeren** voor een kasticket of rekprijs. Een foto van een Nederlandstalig ticket is optioneel. Controleer per regel de datum, verpakking, eventuele korting en de prijs voor één verpakking. Deel een totaal voor meerdere stuks eerst door het aantal.
3. Scan de barcode op de verpakking of typ hem over. Zonder barcode kun je de prijs wel bewaren en opzoeken onder **Overzicht**.
4. Druk op **Prijs bevestigen**. Een ticket met meerdere producten kun je per regel verwerken. Onder **Overzicht** kun je een fout verwijderen en onder **Invoeren** de juiste prijs toevoegen.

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
