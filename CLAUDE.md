# ff-etf

PWA personal d'en Francesc per seguir la seva cartera d'ETF. Adreça: https://ff-etf.ffontsere.workers.dev/. Es publica fent merge a `main`: GitHub Pages la construeix i el Worker `ff-etf` (`cloudflare/`) la serveix en un origen propi, separat de les altres apps. Aquest Worker només s'ha de tornar a desplegar si canvia `cloudflare/`.

**Idioma:** respon sempre en català, curt i directe. Interfície en català, formats `ca-ES`.

## Estructura

- `index.html`: app ja compilada (React 18 UMD + Recharts). **Els canvis es fan directament aquí**: el JSX antic no està al dia.
- `sw.js`: service worker. Puja `CACHE` (`ff-etf-vN`) a cada publicació, i `BUILD` d'`index.html` amb el mateix valor: si l'app queda oberta en segon pla, així sap que és vella i es recarrega sola (`reloadIfOld`).
- `lib/`: React, Recharts i la tipografia Barlow, allotjats aquí (versió al nom del fitxer; si en canvies una, canvia-la també a `index.html` i a `LIBS` de `sw.js`).
- `manifest.webmanifest`.
- `cloudflare/`: Worker de l'adreça pròpia (capçaleres de seguretat i llista de fitxers permesos). Si canvies la CSP, canvia-la aquí i a `index.html`.
- `.github/workflows/vigilant.yml`: cada dia feiner comprova `/health` del bot i obre una incidència si el brief no ha arribat.
- Dades a `localStorage`, sincronitzades amb el Worker personal `ff-agent` (`/tracker`), que també és el bot de Telegram. Infraestructura personal: prefix `ff-`, KV `FF_DATA`.

## Regles

- **Dades (prioritat màxima):** cap acció destructiva sense confirmació i amb «Desfer»; còpia automàtica local abans d'esborrar o restaurar; la restauració valida l'esquema (`etfs`, `snapshots`, números) i ensenya un resum abans; «Esborrar-ho tot» no buida el Worker; migracions versionades (una còpia antiga s'ha de poder carregar).
- **Sincronia:** en dos sentits amb `base`, 409 i fusió; reintents en obrir l'app i en tornar la connexió.
- **Càlculs:**
  - TWR per ETF i per cartera, descomptant aportacions (també en dies sense valor).
  - A la vista, sempre diners: posat, valor i guany (€ i % sobre el posat, `moneySummary`). El TWR només s'usa als gràfics a base 100; no el tornis a posar com a xifra (confon en Francesc: pot ser negatiu guanyant diners).
  - Comparar parteix del valor del primer dia registrat (`fairRows`), no del que s'havia posat abans.
  - `parseMoney` a tots els imports («2.035» = 2.035 €). Els camps en € (`Field` amb sufix «€») posen el punt de milers mentre s'escriu (`typeMoney`); per omplir-los, sempre `cashText`.
  - Resum: la xifra destacada és sempre la situació real d'avui; el pla només hi surt com a informació («Si segueixes el pla») i el consell de la banda només des de `bandFrom` i sobre xifres reals.
  - Projecció 70/30 («Si segueixes el pla») amb la mateixa convenció que el bot: el desplegament pendent compta com a invertit (`pendingDeployment` aquí i al Worker).
  - Seguiment del pla (`planStatus`, mateix codi al bot): compta les aportacions al Fidelity que consten al Registre, no les dates; correcció manual a `settings.planDone`. L'aportació és `planMonthly` (1.300 €): `deployMonthly` (750 €) surt del cash que ja hi ha i la resta és estalvi nou, que també fa créixer el total.
  - ETF venut: surt del valor des d'`archivedAt`. ETF afegit amb guany previ: `prior: true`, entra pel seu valor.
  - Comparar amb el compte remunerat d'Openbank (tipus configurable).
  - El registre automàtic del bot es va suprimir (24-12-2026). Els registres antics marcats `auto` es conserven i no sobreescriuen valors manuals.
- **Registre:** en desar, només canvien els camps que s'han tocat. Un canvi del 8 % o més sense moviment avisa que pot faltar una aportació (`looksLikeFlow`); si hi ha aportacions posteriors a l'últim cash, el Resum avisa que el total les pot comptar dues vegades (`flowsAfterCash`).
- **Service worker:** xarxa primer per a la pàgina, amb `cache: "reload"` (en recuperar l'app tancada, el navegador serviria la còpia HTTP vella sense comprovar-la) i mai una pàgina amb `BUILD` inferior a `CACHE`; còpia instal·lada de reserva; les pàgines que no responen a `ff-etf-build` (v1.8.3 o anteriors) es tornen a carregar; llibreries desades a `install`. Només s'esborren memòries cau `ff-etf-*` (altres apps comparteixen domini).
- **Disseny:** sense mode fosc i sense aspecte de plantilla; mantén la línia de la v1.4 (Barlow, colors de canonades). Contrast 4,5:1 i `aria-label` a la navegació.
- **Seguretat:** cap token al codi ni a la consola ni a les URL. Cap script ni font extern: tot a `lib/`. La CSP d'`index.html` només permet connectar amb el Worker `ff-agent`.
- Si un canvi afecta el format de dades o `/tracker`, cal canviar també el Worker `ff-agent` (no és en aquest repo): digues-ho.

## Com fer un canvi

Ganxos de Claude Code (`.claude/settings.json` + `.claude/hooks/`): aturen commits a `main` i commits amb secrets, passen `node --check` a cada `<script>` i `npm run test:unit` després de cada edició d'`index.html`, i recorden pujar `CACHE` a `sw.js`.

1. Branca nova, mai directament a `main`. Mostra el diff abans del commit.
2. Puja la versió de l'app, `CACHE` de `sw.js` i `BUILD` d'`index.html` (iguals).
3. `npm test` (cal `npm install` la primera vegada) ha d'acabar amb 0 errors. GitHub Actions («Proves») les repeteix a cada push.
   - `tests/calculs.test.mjs`: `parseMoney`, TWR per ETF i per cartera (aportacions en dies sense valor), anualització, tipus equivalent al compte remunerat, part segura i banda 70/30, migració i validació de còpies.
   - `tests/xifres.test.mjs`: 3.000 carteres inventades calculades per l'app i per un segon mètode sense codi compartit. Si toques un càlcul que es mostra, afegeix-l'hi.
   - `tests/sync.test.mjs`: fusió amb el Worker (`auto` del bot vs manual, esborrats, participacions, liquiditat).
   - `tests/smoke.test.mjs`: Playwright amb **dades inventades** (mai les reals): càrrega, totes les pestanyes sense errors de consola, banda, una edició, un esborrat amb desfer i una restauració. Qualsevol petició externa fa fallar la prova. Playwright és a `package.json`; el navegador s'instal·la un cop amb `npx playwright install chromium`.
   - Càlcul nou o tocat: afegeix-ne el cas (`tests/load-app.mjs` carrega funcions d'`index.html` pel nom, sense DOM).
4. PR amb resum curt i què ha de comprovar Francesc al mòbil.
