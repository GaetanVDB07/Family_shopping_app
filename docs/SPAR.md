# SPAR Colruyt Group in Shopy 1.16

## Eerste gebruik

1. Open op de boodschappenlijst **SPAR → Folder**. Zoek een product en controleer verpakking, actievoorwaarden en einddatum. **+ Lijst** neemt de productnaam mee. De prijs blijft leeg.
2. De familiebeheerder kiest bij **Instellingen → Favoriete winkels → SPAR** één gezinswinkel. Elke familie maakt haar eigen keuze. Bij een winkelwissel blijft de geschiedenis per vestiging bewaard.
3. Kies **SPAR → Invoeren**. Gebruik een foto van een Nederlandstalig kasticket of vul een prijs zelf in. Een rekprijs kan ook zonder ticket. Controleer per regel de datum, verpakking, eventuele korting en de prijs voor één verpakking. Deel een totaal voor meerdere stuks eerst door het aantal.
4. Scan de barcode op de verpakking of typ hem over. Zonder barcode kun je de prijs wel bewaren en opzoeken onder **SPAR → Prijzen**.
5. Druk op **Prijs bevestigen**. Een ticket met meerdere producten kun je per regel verwerken. Onder **Prijzen** kun je een fout verwijderen en onder **Invoeren** de juiste prijs toevoegen.

## Wat zie je bij Scan?

- De nieuwste gewone prijs van dezelfde vestiging en barcode krijgt voorrang tot en met 30 dagen na de waarneming. Bij een gelijke datum telt het kasticket eerst. Bij een gelijke bron en datum wint de laatst ingevoerde prijs. Dit is een schatting.
- Een recent afgevinkt product op de huidige lijst geeft een tweede aanwijzing. Dat bedrag geldt voor de volledige hoeveelheid. Bij een eerdere lijstregel voor bijvoorbeeld twee liter kan je de prijs per verpakking niet met één tik overnemen.
- **Product en prijzen zoeken** toont afzonderlijk publieke acties en eerdere meldingen. De algemene folder heeft geen betrouwbare barcodekoppeling. Een gelijkaardige naam volstaat niet om de prijs van een product te bepalen.
- Oudere SPAR-prijzen en kortingen blijven in de geschiedenis. De app haalt de laatste 300 waarnemingen voor de gekozen winkel op. Alleen afgevinkte lijstproducten met een prijs tellen mee voor het gezinsbudget.

## Bronnen en privacy

De [winkelgids van SPAR Colruyt Group](https://www.mijnspar.be/winkels) levert vestigingen via de [sitemap](https://www.mijnspar.be/sitemap.xml). De namen zijn afgeleid van de webadressen. De folder gebruikt de [publieke productlijst van PrijsProfeet](https://www.prijsprofeet.be/api/v1/products?retailer=spar_be&page_size=100&page=1) met een filter op de bron, euro, actieve status en geldigheidsperiode. Zie ook de [API-voorwaarden](https://www.prijsprofeet.be/api-voorwaarden). Er is geen koppeling met de kassa of de live rekprijzen van een filiaal.

De server hergebruikt de winkelgids maximaal twaalf uur en de folder maximaal vier uur, uiterlijk tot de volgende Belgische kalenderdag. Deze opvragingen bevatten geen gezinswinkel, ticket of zoektekst. De bestaande publieke barcodezoekfunctie verstuurt de barcode pas wanneer je daarop drukt.

De foto en de herkende tekst worden op het toestel verwerkt met Tesseract.js. Het Nederlandse taalmodel en de herkenningssoftware komen van de eigen app. Alleen de prijsregels die je bevestigt worden als gezinsgegevens bewaard. Gebruik een scherpe foto met voldoende contrast. Controleer vooral gewichten, losse kortingsregels en aantallen.
