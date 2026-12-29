# Same Error

A live error board for coding workshops. Ten people hit the same error, the host answers once, and everyone who has it sees the fix.

![Host view: three people share one error](docs/host.png)

1. The host creates a workshop and shares a 6-character code.
2. Attendees join without an account and paste their error.
3. Matching errors become one entry with a live count, even when folders and line numbers differ.
4. The host writes a fix. It appears on every screen.
5. Afterwards, "Copy summary" gives the host the errors ranked by how many people hit them.

## Set it up
You need Node 22.18 or newer and a free [Supabase](https://supabase.com) project.

1. **Database:** open SQL Editor, paste `supabase/migrations/20261228000000_init.sql`, and run it once.
2. **Anonymous sign-ins:** turn them on in the project's Authentication settings, under sign-in providers.
3. **Keys:** `cp .env.example .env.local`, then fill in the project URL and the publishable key.
4. **Run:** `npm install && npm run dev`, then open http://localhost:3000.

**Before a real workshop:** Supabase allows 30 anonymous sign-ins per hour from one IP address by default, and a classroom usually shares one. Raise it in Authentication, Rate Limits. Free projects also pause after about a week of low activity.

## How it uses Supabase
| Part | Used for |
|---|---|
| Auth | Anonymous sign-in, so each visitor has an identity without an account |
| Postgres | Three functions create a room, join it and file an error. Counts are per person, not per paste |
| Row Level Security | Members read their room's errors. Only the host writes a fix. Only the author reads a full paste |
| Realtime | New errors, counts and fixes arrive without a reload |

The browser talks to Supabase directly, so the database rules are the security. There is no server code and no secret key.

## Limits
- Errors match when their main message is the same after paths, line numbers, times and ids are removed. Different wording for one cause stays separate.
- Common passwords, keys and emails are hidden in the browser before anything is sent. This catches usual formats, not everything.
- An anonymous visitor who clears their browser data becomes a new person. A host who does so loses the host role.
- Old workshops are not deleted automatically.

## Tests
```bash
npm test                                                 # error matching, and the real SQL rules in an in-memory Postgres
npx playwright install chromium && npm run test:browser  # a host and three attendees in real browsers
```
The browser test uses a small local stand-in for Supabase's web services. It runs the real SQL, but not Supabase itself.
