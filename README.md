# ⚜️ Duelo Aristocrático

Juego de **cachetadas infinitas** (inspirado en *Rose & Camellia*) para **Telegram Web App**, desplegable en **Vercel** (estático + 1 Serverless Function) con leaderboard en **Vercel KV**.

Esperás el destello rojo, tocás **ESQUIVAR**, y cuando la rival queda aturdida, **CACHETADA**. Cada rival vencida = 1 punto. 3 vidas de "Dignidad". Dificultad creciente.

## Estructura

```
duelo-aristocratico/
├── index.html        # Marcado + carga del SDK de Telegram y las fuentes
├── style.css         # Estética salón victoriano pastel + marcos dorados
├── game.js           # Lógica del duelo (canvas), Telegram, API
├── api/
│   └── scores.js     # Serverless Function: guarda y devuelve el Top 20
├── package.json
├── vercel.json
└── .gitignore
```

## Despliegue en Vercel

1. Subí esta carpeta como proyecto nuevo en Vercel (framework: **Other**; sin build command).
2. **Base de datos (Vercel KV / Upstash):** podés crear una nueva **o reutilizar la misma** de los otros juegos (Torre de Neón, Corte Samurái…). Storage → tu base KV → **Connect Project** → seleccioná este proyecto. Las variables `KV_REST_API_URL` y `KV_REST_API_TOKEN` se inyectan solas.
3. **Variable manual:** agregá `BOT_TOKEN` (el mismo token del bot) en Settings → Environment Variables. Se usa para validar la firma `initData` de Telegram.
   - `ALLOW_INSECURE_SCORES=1` solo para pruebas locales fuera de Telegram (no usar en producción).
4. Redeploy.

### Base de datos compartida (sin mezclar puntajes)

Todos los juegos pueden usar **una sola base KV**. Cada juego envía su `gameId` y el backend aísla los datos con un prefijo:

| Juego | gameId | Claves en Redis |
|---|---|---|
| Duelo Aristocrático | `slap_duel` | `slap_duel:scores`, `slap_duel:scores:<grupo>`, `slap_duel:names` |
| Cruce Felino | `black_cat_cross` | `black_cat_cross:*` |
| Torre de Neón | `torre` | `torre:*` |
| Corte Samurái | `samurai` | `samurai:*` |

El `gameId` se valida contra una lista blanca, así un cliente no puede escribir claves arbitrarias.

### Leaderboard POR GRUPO

Cuando el juego se abre desde un grupo, el bot incrusta `?startapp=g<idDelGrupo>`. Telegram entrega ese dato **firmado** dentro de `initData` (`start_param`); el backend lo re-deriva (no es falsificable) y usa la clave `slap_duel:scores:<grupo>`. En privado se usa el Top global. Los nombres (`slap_duel:names`) son globales y compartidos.

## Integración con el bot

`src/modules/duelo/duelo.module.ts` registra `/duelo` (alias `/cachetadas`). Necesita en el `.env` del bot:

- `DUELO_WEBAPP_URL` — URL pública de este proyecto en Vercel.
- `BOT_USERNAME` — username del bot (sin @), para el link de grupo.

En **privado** usa un botón `web_app`. En **grupos** usa el link `t.me/<BOT_USERNAME>/duelo` (Mini App con short name **duelo** registrada en BotFather con `/newapp`), que Telegram abre en su propio WebView.

## Controles

- 💨 **ESQUIVAR** (o flecha ←/A): esquivar la bofetada durante el destello rojo.
- ✋ **CACHETADA** (o flecha →/D/Espacio): golpear cuando la rival está aturdida.
