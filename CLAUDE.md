# ff-etf

PWA personal d'en Francesc per seguir la seva cartera d'ETF. Publicada a https://ffontsere.github.io/ff-etf/ des de `main`.

**Idioma:** respon sempre en català, curt i directe. Interfície en català, formats `ca-ES`.

## Estructura

- `index.html`: app ja compilada (React 18 UMD + Recharts). **Els canvis es fan directament aquí**: el JSX antic no està al dia.
- `sw.js`: service worker. Puja `CACHE` (`ff-etf-vN`) a cada publicació.
- `manifest.webmanifest`.
- Dades a `localStorage`, sincronitzades amb el Worker personal `ff-agent` (`/tracker`), que també és el bot de Telegram. Infraestructura personal: prefix `ff-`, KV `FF_DATA`.

## Regles

- **Dades (prioritat màxima):** cap acció destructiva sense confirmació i amb «Desfer»; còpia automàtica local abans d'esborrar o restaurar; la restauració valida l'esquema (`etfs`, `snapshots`, números) i ensenya un resum abans; «Esborrar-ho tot» no buida el Worker; migracions versionades (una còpia antiga s'ha de poder carregar).
- **Sincronia:** en dos sentits amb `base`, 409 i fusió; reintents en obrir l'app i en tornar la connexió.
- **Càlculs:**
  - TWR per ETF i per cartera, descomptant aportacions (també en dies sense valor).
  - `parseMoney` a tots els imports («2.035» = 2.035 €).
  - Banda 70/30 amb la mateixa convenció que el bot.
  - Comparar amb el compte remunerat d'Openbank (tipus configurable).
  - Els registres `auto` del bot no sobreescriuen valors manuals.
- **Service worker:** xarxa primer per a la pàgina, memòria cau de reserva; llibreries desades a `install`.
- **Disseny:** sense mode fosc i sense aspecte de plantilla; mantén la línia de la v1.4 (Barlow, colors de canonades). Contrast 4,5:1 i `aria-label` a la navegació.
- **Seguretat:** cap token al codi ni a la consola ni a les URL. Scripts externs amb `integrity` o allotjats al repo.
- Si un canvi afecta el format de dades o `/tracker`, cal canviar també el Worker `ff-agent` (no és en aquest repo): digues-ho.

## Com fer un canvi

Ganxos de Claude Code (`.claude/settings.json` + `.claude/hooks/`): aturen commits a `main` i commits amb secrets, passen `node --check` a cada `<script>` després de cada edició i recorden pujar `CACHE` a `sw.js`.

1. Branca nova, mai directament a `main`. Mostra el diff abans del commit.
2. Puja la versió de l'app i `CACHE` de `sw.js`.
3. Prova amb Playwright i **dades inventades** (mai les reals): càrrega, totes les pestanyes sense errors de consola, una restauració, una edició i un esborrat amb desfer.
4. PR amb resum curt i què ha de comprovar Francesc al mòbil.
