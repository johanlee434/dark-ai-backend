# DARK AI Backend

Real-AI backend for the DARK AI site (https://johanlee434.github.io/Ai/).
The website itself is static (GitHub Pages), so it cannot hold an API key.
This small Node.js server holds the key and talks to Google Gemini.

- POST /api/chat with { "message": "...", "history": [...] } returns { "reply": "..." }
- GET / returns a health check
- Persona: DARK AI answers in a dark, mysterious, confident tone, in the same language as the question (romanized Bangla / Banglish or English)
- CORS allows only https://johanlee434.github.io
- Rate limit: 20 requests/minute per IP, max message 2000 characters
- No dependencies — built-in Node http + fetch (Node 18+)

## Deploy (Railway)
1. Railway: New Project, Deploy from GitHub repo, pick dark-ai-backend.
2. Service, Variables: add GEMINI_API_KEY with your key from https://aistudio.google.com/apikey (never paste the key in chat, GitHub, or frontend code).
3. Settings, Networking, Generate Domain for a public URL.

## Deploy (Render)
1. Render: New, Web Service, connect the repo. Start command: npm start
2. Environment: add GEMINI_API_KEY.
3. Free tier sleeps when idle; first reply may take ~30s.

## Connect the website
Replace REPLACE_WITH_BACKEND_URL in the updated frontend script.js with the backend URL, then replace script.js in the johanlee434/Ai repo.
