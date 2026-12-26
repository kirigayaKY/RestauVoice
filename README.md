# RestauVoice

Assistant vocal intelligent pour restaurants, construit avec Next.js, TypeScript,
Tailwind CSS, Neon PostgreSQL et Prisma.

## Démarrage

```bash
npm install
npm run dev
```

L’application est disponible sur `http://localhost:3000`.

## Configuration locale

Copiez les valeurs nécessaires depuis `.env.example` vers `.env.local`.
Ne jamais ajouter `.env.local` au dépôt Git.

Pour Neon PostgreSQL, renseignez `DATABASE_URL` et `DATABASE_URL_UNPOOLED`,
puis générez et appliquez le schéma :

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

Avant `db:seed`, configurez `RESTAURANT_NAME`, `RESTAURANT_PHONE`,
`RESTAURANT_TIMEZONE`, `RESTAURANT_CURRENCY` et, facultativement,
`RESTAURANT_MENU_JSON` (tableau JSON d'articles avec `name` et `price` entiers).
Les montants du menu sont exprimés dans la monnaie définie par
`RESTAURANT_CURRENCY` (XOF par défaut).

## Appels entrants en direct (Twilio + OpenAI Realtime)

Le serveur vocal utilise un flux WebSocket bidirectionnel. Vercel prend en charge
les WebSockets dans ses Functions Node.js ; les appels sont limités par la durée
maximale configurée pour une Function (300 secondes ici).

1. Importez le dépôt GitHub dans Vercel et déployez l’application Next.js.
2. Dans Vercel, définissez pour l’environnement Production :
   `APP_URL` (origine HTTPS publique sans chemin),
   `AUTH_SECRET`, `CRON_SECRET`, `TELEPHONY_PROVIDER=twilio`,
   `TELEPHONY_ACCOUNT_SID`, `TELEPHONY_AUTH_TOKEN`,
   `TELEPHONY_PHONE_NUMBER`, `OPENAI_API_KEY`,
   `OPENAI_REALTIME_MODEL` et `OPENAI_REALTIME_VOICE`.
   Ne mettez jamais les clés dans le dépôt.
3. Redéployez après avoir enregistré ces variables.
4. Dans la console Twilio, configurez le numéro du restaurant pour envoyer les
   appels entrants vers `https://<votre-domaine>/api/twilio/voice` en méthode
   `POST`.
5. Pour activer les rappels téléphoniques, configurez un planificateur qui
   appelle `GET /api/cron/reminders` avec
   `Authorization: Bearer <CRON_SECRET>`. Vercel Hobby ne permet qu'une
   exécution quotidienne ; pour des rappels ponctuels, utilisez Vercel Pro
   (cron par minute) ou un planificateur externe. Les rappels ne sont créés que
   si le client donne son accord explicite pendant l'appel.

En local, `npm run dev` démarre aussi le serveur WebSocket ; utilisez un tunnel
HTTPS/WSS public et renseignez son origine dans `APP_URL`.

Les webhooks vérifient la signature Twilio. Les appels enregistrent les
commandes et demandes de réservation dans Neon, et envoient une notification
Telegram. Configurez `TELEGRAM_CHAT_ID` avec le chat destinataire. Ne désactivez
pas les vérifications et ne partagez pas les clés.

## Vérification

- Interface : `http://localhost:3000`
- Santé de l’application : `http://localhost:3000/api/health`

## Scripts

- `npm run dev` — serveur de développement
- `npm run build` — build de production
- `npm run lint` — vérification ESLint
- `npm run db:generate` — générer le client Prisma
- `npm run db:migrate` — créer une migration Prisma
- `npm run db:push` — synchroniser le schéma vers Neon
- `npm run db:studio` — ouvrir Prisma Studio
