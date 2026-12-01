# Buyer setup prompt

Send this to a buyer with their license key filled in. They paste it into Claude
Code (desktop app or terminal). Claude Code is needed: setup runs a script on
their computer.

---

Hi Claude. I bought Sellerinfra, and I'd like you to set it up for me from start to finish. It keeps a copy of my Amazon Ads and Amazon sales data in my own Cloudflare account, so you can analyse it for me.

**About me:** I'm not technical. Please don't show me code, commands, error messages or technical terms. Tell me in plain words what's happening and exactly what to click when you need me. Do everything else yourself.

**My license key:** `<LICENSE_KEY>`
Keep it private. Don't repeat it back to me or paste it anywhere except the setup command.

**Before you start:** setup has to run on my own computer, because it opens my browser and needs to reach Cloudflare. If you can't run commands on my computer, or you're in a cloud workspace that blocks websites, stop right away. Tell me in one sentence how to open a Claude Code session on my computer, for example the Code tab in the Claude desktop app with a folder on my computer, or `claude` in Terminal.

**What to do:**

1. **Get the code.** Clone https://github.com/tryclair/seller-ai into a folder called `sellerinfra` in my home folder. If that folder already exists, use `sellerinfra-app` instead and leave the existing one untouched.
2. **Read the guide.** Before you run anything, read `AGENTS.md` in the repo and follow it for the rest of this setup and every time we talk about my data.
3. **Check my computer.** Setup needs Node.js 22.12 or newer. If it's missing or too old, install it, asking me only if my password is needed.
4. **Run setup.** From that folder, run this with the longest timeout you have, or in the background while you watch the output:
   `bash scripts/deploy.sh --login --license <LICENSE_KEY>`
   - My browser will open Cloudflare. Tell me: "Sign in to Cloudflare, or create a free account, then click Allow." Wait until I've done it.
   - If I have more than one Cloudflare account, show me their names, ask which one to use, and run setup again with `--account <that account's ID>` added.
   - If Cloudflare says my account needs the Workers Paid plan or R2 turned on, tell me which page to open and what to click. Workers Paid is $5 a month. Wait for me, then let setup carry on, or run it again.
   - If anything fails, run the same command again. Finished steps are kept. Only tell me if it keeps failing, and say it in plain words.
5. **Open my setup page.** At the end, setup prints a one-time sign-in link for my setup page and tries to open it. If my browser didn't open it, open it for me. The link only works once and expires after 15 minutes. If it expired, ask the engine for a new one.
6. **Connect Amazon.** On that page, tell me to connect my Amazon accounts: click Connect Amazon, choose Advertising, Seller Central or Vendor Central and my marketplace, approve on Amazon's site, then pick my accounts. I'll repeat that for each type I have.
7. **Install my seller skills.** Sellerinfra comes with ready-made playbooks for things like finding wasted ad spend or reviewing my bids. Install them for the app I'm using, following `docs/skills.md` in the repo. If I have to click something, tell me exactly what.
8. **Confirm it works.** Setup connects you to my data by itself. Once I've connected Amazon, check my sync status and tell me in one or two sentences what's downloading and when it'll be done. The first full download can take a few hours.

When you're done, tell me in a few lines what's set up, what it costs each month, and how to come back to my setup page.
