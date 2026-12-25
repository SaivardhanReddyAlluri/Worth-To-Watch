WORTH THE WATCH (live version): setup guide
==========================================

Files you need in ONE folder:
  server.js     the program that talks to YouTube and scores videos
  index.html    the website you see in the browser
  .env          holds your secret API key (you create this, see step 3)

STEP 1. Install Node.js (once)
  Go to nodejs.org, download the LTS version, install it.
  Check it worked: open a terminal and type   node --version

STEP 2. Get a free YouTube API key (once)
  1. Go to console.cloud.google.com and sign in.
  2. Create a new project (any name).
  3. Search for "YouTube Data API v3" and press Enable.
  4. Open Credentials, press Create credentials, choose API key.
  5. Copy the key.
  Free limit: 10,000 units a day. One search costs about 102 units,
  so roughly 95 searches a day. The same search is saved for an hour.

STEP 3. Add your key
  Make a copy of the file ".env.example" and name the copy ".env"
  Open ".env" and replace paste-your-key-here with your key.
  Never share this file or upload it to GitHub.

STEP 4. Run it
  Open the folder in VS Code. Press Ctrl+` to open the terminal. Type:
      node server.js
  Open http://localhost:3000 in your browser.
  Press Ctrl+C in the terminal to stop it.

No key yet? Skip steps 2 and 3. It runs in DEMO mode with sample videos,
so you can see how the page works.

HOW THE SCORE WORKS (all in server.js, function scoreVideo)
  Audience approval   30   likes divided by views
  Discussion          10   comments divided by views
  Momentum            15   views per month
  Channel size        10   subscribers
  Structure           15   chapters and a useful description
  Length fit          10   matches your goal (see FIT near the top)
  Freshness           10   newer is better, faster for "Make content"
  Clickbait penalty  up to -15 for shouting titles and hype words
Only videos scoring 45 or more are shown, best first, up to 8.

EASY CHANGES
  Show more or fewer videos:  search for  slice(0, 8)  in server.js
  Change the minimum score:   search for  r.score >= 45
  Change ideal lengths:       edit the FIT list at the top
  Change a score weight:      edit the numbers inside scoreVideo

PUTTING IT ONLINE LATER
  Hosts like Render or Railway can run a Node program for free or cheaply.
  Add YOUTUBE_API_KEY in their settings. Do not put the key in the code.
