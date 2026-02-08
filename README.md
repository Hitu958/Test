# ArcadeX Website — Full Product Blueprint (Implemented Base)

## Modules in dashboard
- Moderation panel
- Music web control
- AutoMod builder
- Giveaways manager
- Premium system
- Welcome config
- Server settings + stats
- Embed builder

## 1) API schemas

### Security / Auth
#### `GET /api/security/csrf`
```json
{ "csrfToken": "abc123" }
```

#### `GET /api/auth/me`
```json
{
  "user": {
    "id": "123",
    "username": "Hitansh",
    "avatar": "url"
  },
  "servers": [
    { "id": "1", "name": "Arcade", "permissions": ["ADMIN"] }
  ]
}
```

### Welcome
#### `POST /api/welcome/save/:serverId`
```json
{
  "enabled": true,
  "background": "bg.png",
  "text": "Welcome {user}!",
  "channelId": "123"
}
```
Response:
```json
{ "ok": true }
```

#### `POST /api/welcome/test/:serverId`
```json
{ "ok": true, "message": "Welcome ArcadeOwner!" }
```

### Music
#### `POST /api/music/control/:serverId`
```json
{ "action": "skip", "volume": 80, "mode247": true }
```
Response:
```json
{ "status": "playing", "state": {} }
```

#### `GET /api/music/state/:serverId`
```json
{
  "song": { "title": "Believer", "duration": 210, "requester": "ArcadeUser" },
  "queue": []
}
```

### Moderation
#### `POST /api/moderation/action`
```json
{
  "serverId": "1",
  "userId": "9",
  "action": "timeout",
  "duration": 3600,
  "reason": "Spam"
}
```

#### `GET /api/moderation/logs/:serverId`
```json
{ "logs": [] }
```

### AutoMod
#### `POST /api/automod/rules/:serverId`
```json
{
  "type": "link_spam",
  "action": "timeout",
  "threshold": 5,
  "enabled": true,
  "priority": 1
}
```

#### `GET /api/automod/rules/:serverId`
```json
{ "rules": [] }
```

### Giveaways
#### `POST /api/giveaways/create`
```json
{
  "serverId": "1",
  "channelId": "2",
  "prize": "Nitro",
  "durationMinutes": 60,
  "winners": 1,
  "roleRequirement": ""
}
```

#### `POST /api/giveaways/end`
```json
{ "serverId": "1" }
```

#### `GET /api/giveaways/:serverId`
```json
{ "items": [] }
```

### Premium
#### `POST /api/premium/checkout`
```json
{ "plan": "pro", "serverId": "1" }
```
Response:
```json
{ "checkoutUrl": "https://pay..." }
```

#### `POST /api/premium/cancel`
```json
{ "ok": true }
```

#### `GET /api/premium/status`
```json
{ "plan": "free", "expiresAt": "N/A", "history": [] }
```

### Embed Builder
- `GET /api/embed/bootstrap`
- `POST /api/embed/templates`
- `POST /api/embed/send`

## 2) Database structure (in-memory model)
- users
- sessions
- servers
- welcomeSettings
- musicState
- moderationLogs
- automodRules
- giveaways
- premium
- serverSettings
- stats
- embedTemplates
- embedHistory

## 3) UI structure
- Dashboard home is now lightweight and links to dedicated module pages
- Pages are split by module: `welcome.html`, `music.html`, `moderation.html`, `automod.html`, `giveaways.html`, `premium.html`, `settings.html`
- Embed builder remains separate: `embed-builder.html`

## 4) Deploy plan
### Render / Railway
1. Push repo
2. Start command: `node server.js`
3. Set env:
   - `DISCORD_CLIENT_ID`
   - `DISCORD_CLIENT_SECRET`
   - `DISCORD_REDIRECT_URI=https://yourdomain/api/auth/discord/callback`
4. Update OAuth redirect in Discord portal
5. Update `API_BASE_URL` in frontend if domain changes

## Security baseline
- CSRF token + header check for POST
- Session cookie auth
- Rate limit per IP
- Per-server permission validation
- Frontend never uses Discord token

## Run local
```bash
npm start
```
Open:
- `http://localhost:4173/index.html`
- `http://localhost:4173/dashboard.html`
- `http://localhost:4173/welcome.html`
- `http://localhost:4173/music.html`
- `http://localhost:4173/moderation.html`
- `http://localhost:4173/automod.html`
- `http://localhost:4173/giveaways.html`
- `http://localhost:4173/premium.html`
- `http://localhost:4173/settings.html`
- `http://localhost:4173/embed-builder.html`
- `http://localhost:4173/docs.html`


## Async Jobs Queue (Blocks-compatible execution)
ArcadeX now supports a queue-first worker pattern for all state-changing features.

Flow:
1. Website enqueues work with `POST /api/jobs/create`.
2. Blocks worker polls `GET /api/jobs/next`.
3. Worker executes logic and acknowledges via `POST /api/jobs/done`.
4. Website polls `GET /api/jobs/status/:jobId` to finish loading state.

### Job endpoints
- `POST /api/jobs/create`
- `GET /api/jobs/next`
- `POST /api/jobs/done`
- `GET /api/jobs/status/:jobId`

### Supported job types for `/api/jobs/create`
- `embed`
- `giveaway`
- `moderation`
- `music`
- `welcome`
- `automod`
- `premium`
- `settings`

### Legacy feature endpoints
Feature endpoints such as giveaway/music/moderation/welcome/settings/premium/embed POST routes now enqueue jobs and return `jobId` + `status` so both direct API callers and worker-based orchestration are supported.
