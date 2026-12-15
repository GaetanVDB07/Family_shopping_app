# Winkelprijzen in Shopy 1.19

## Winkels van je familie

De beheerder kiest bij **Instellingen → Favoriete winkels** de ketens waar jullie boodschappen doen. Iedereen in de familie kan daarna kastickets en rekprijzen invoeren voor deze winkels.

Voor SPAR Colruyt Group kun je ook één vestiging kiezen. Typ minstens twee letters van de plaats of de winkelnaam. Tik op een van de vijf suggesties en daarna op **Favorieten opslaan**. Gebruik **Wijzigen** om een andere vestiging te zoeken of de keuze te wissen. De zoekopdracht blijft op je toestel.

Zonder vestiging bewaart de app prijzen per keten. Bij een andere vestiging of een wijziging van de favorieten blijft de eerdere geschiedenis bewaard. Ze verschijnt weer zodra je dezelfde selectie maakt.

## Een kasticket toevoegen

1. Tik online op **Ticket** op de boodschappenlijst of kies **Prijzen → Kasticket toevoegen**. Kies een foto of maak er een via de fotokiezer van je telefoon. Het toestel moet de afbeelding kunnen openen. De limiet is 20 MB.
2. Controleer winkel, vestiging en datum. Bij een herkende keten stelt Shopy de favoriete winkel van die keten voor. De foto bewijst op zichzelf niet dat je in de gekozen vestiging was.
3. Kijk de regels na. Vul per regel het aantal verpakkingen en de prijs van één verpakking in. Markeer kortingen als actieprijs. Onzekere regels staan standaard uit. Ontbreekt er iets, kies dan **Regel toevoegen**.
4. Shopy vergelijkt het herkende ticketbedrag met alle regels, ook de regels die je niet bewaart. Corrigeer een verschil of bevestig dat je de geselecteerde prijzen hebt gecontroleerd. Een verschil kan bijvoorbeeld door leeggoed komen. Na elke wijziging moet je een resterend verschil opnieuw bevestigen. Ook een afgekapt ticket of een AI-scan zonder herkend totaal vraagt bevestiging.
5. Kies **Prijzen bewaren** om de aangevinkte prijzen per verpakking samen te bewaren. Dat kan voor maximaal 100 regels per keer. Dubbele identieke regels op dezelfde dag tellen als één prijswaarneming. De uitgaven in je budget blijven gelijk.

De app probeert lokale schaduwen te verminderen, tekst recht te zetten en zo nodig de foto nogmaals uit te lezen. Kies **Foto bekijken** om de bedragen te controleren. Bij een omgekeerde leesrichting kun je **180° draaien** proberen. Bij een afgesneden of erg onscherpe bon helpt een nieuwe foto. Zorg dat ook de rechterrand met de prijzen zichtbaar is.

## Prijzen op de boodschappenlijst

Open **Prijzen** voor het overzicht. Bij meerdere favorieten kies je bovenaan de winkel. Onder **Invoeren** kun je ook één prijs met de hand invoeren. Bij een fout kun je de regel uit het overzicht verwijderen en opnieuw invoeren.

Via **Barcode** kun je per regel de verpakking scannen of de code overtypen. Zonder barcode kun je de prijs wel bewaren en opzoeken onder **Overzicht**.

**Folder** is beschikbaar voor ALDI en SPAR Colruyt Group. Zoek een product en controleer verpakking, actievoorwaarden en einddatum. **+ Lijst** neemt de productnaam mee. De prijs blijft leeg.

## Wat zie je bij Scan?

- De nieuwste gewone prijs per gekozen winkel en barcode krijgt voorrang tot en met 30 dagen na de waarneming. Bij een gelijke datum telt het kasticket eerst. Bij een gelijke bron en datum wint de laatst ingevoerde prijs. Dit is een schatting.
- Een recent afgevinkt product op de huidige lijst geeft een tweede aanwijzing. Dat bedrag geldt voor de volledige hoeveelheid. Bij een eerdere lijstregel voor bijvoorbeeld twee liter kan je de prijs per verpakking niet met één tik overnemen.
- **Product en prijzen zoeken** toont afzonderlijk publieke acties en eerdere meldingen. De algemene folder heeft geen betrouwbare barcodekoppeling. Een gelijkaardige naam volstaat niet om de prijs van een product te bepalen.
- De app laadt eerst de 30 nieuwste prijzen per favoriete winkel. Via **Meer prijzen** en de zoekbalk bereik je de volledige geschiedenis van de gekozen winkel. Een barcode zoekt online ook in oudere waarnemingen, zodat recente acties de gewone richtprijs niet verdringen. Alleen afgevinkte lijstproducten met een prijs tellen mee voor het gezinsbudget.

## Bronnen en privacy

De [winkelgids van SPAR Colruyt Group](https://www.mijnspar.be/winkels) levert vestigingen via de [sitemap](https://www.mijnspar.be/sitemap.xml). De namen zijn afgeleid van de webadressen. De folders gebruiken de publieke productlijsten van PrijsProfeet voor [SPAR](https://www.prijsprofeet.be/api/v1/products?retailer=spar_be&page_size=100&page=1) en [ALDI](https://www.prijsprofeet.be/api/v1/products?retailer=aldi_be&page_size=100&page=1) met een filter op de bron, euro, actieve status en geldigheidsperiode. Zie ook de [API-voorwaarden](https://www.prijsprofeet.be/api-voorwaarden). Er is geen koppeling met de kassa of de live rekprijzen van een filiaal.

De server hergebruikt de winkelgids maximaal twaalf uur en de folder maximaal vier uur, uiterlijk tot de volgende Belgische kalenderdag. Deze opvragingen bevatten geen specifieke vestiging, ticket of zoektekst. De bestaande publieke barcodezoekfunctie verstuurt de barcode pas wanneer je daarop drukt.

Bij **Op dit toestel lezen** verwerkt Tesseract.js de foto lokaal. Het Nederlandse taalmodel en de herkenningssoftware komen van de eigen app. Dit blijft de standaard zonder AI-configuratie.

## Optioneel scannen met OpenAI

Bij ingeschakelde AI kies je per foto. Schuif de lijn onder het totaal en boven de betaalgegevens. Alles boven de lijn is zichtbaar voor OpenAI. Gebruik de lokale optie als er nog privégegevens zichtbaar zijn. Pas na **Met OpenAI Terra scannen** stuurt de app de uitsnede als nieuwe JPEG zonder de oorspronkelijke fotometadata via de server naar GPT-6.1 Terra. Ook een mislukte scan kan API-tegoed kosten. Shopy bewaart de foto niet. De aanvraag gebruikt `store: false`. OpenAI kan inhoud volgens het [API-gegevensbeleid](https://developers.openai.com/api/docs/guides/your-data) doorgaans tot 30 dagen bewaren voor misbruikcontrole.

Controleer de suggesties, vooral aantallen, gewichten, kortingen en de gekozen vestiging. Het bedrag in het invoerveld is de prijs per verpakking. Alleen de prijsregels die je bevestigt worden als gezinsgegevens bewaard.

## Instellingen voor de beheerder

Voer de versiegebonden migraties uit voor je AI inschakelt. Gebruik uitsluitend servervariabelen en een genegeerd bestand voor lokale instellingen.

- `SHOPY_OPENAI_API_KEY` bevat de aparte OpenAI-sleutel voor Shopy.
- `SHOPY_RECEIPT_AI_FAMILIES` bevat de toegelaten familie-UUID’s, gescheiden door komma’s. De server controleert ook het lidmaatschap bij elke scan.
- `SHOPY_RECEIPT_MONTHLY_USD_CENTS` is het gezamenlijke maandbudget in hele Amerikaanse centen. Met `100` delen alle families één dollar. Een ontbrekend, ongeldig of nulbudget schakelt AI uit. Op het toestel lezen blijft beschikbaar.

De teller in PostgreSQL geldt voor alle serverprocessen samen en begint elke kalendermaand opnieuw volgens de Brusselse tijd. Shopy reserveert vooraf 6 dollarcent per aanvraag. Is er minder over, dan stopt de scan voordat de foto naar OpenAI gaat. Bij een time-out of ontbrekende verbruiksgegevens blijft de reservering staan. De tabel bewaart alleen de maand en het totaalbedrag.

De berekening gebruikt een ruime schatting op basis van de [Terra-tarieven](https://developers.openai.com/api/docs/models/gpt-6.1-terra), met $2,50 per miljoen invoertokens en $5 per miljoen uitvoertokens. De reservering rekent met maximaal 8.000 invoertokens voor de vaste instructies en één foto en een ingestelde uitvoerlimiet van 8.000 tokens. Controleer deze aannames bij wijzigingen in het model, de tarieven of het invoerformaat. Het appbudget kan afwijken van de werkelijke factuur en geldt alleen voor deze scanner. Per serverproces gelden daarnaast maximaal vier aanvragen per familie en twintig in totaal per minuut.
