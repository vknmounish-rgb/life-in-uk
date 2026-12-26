# Life in the UK Practice

A free, browser-based Life in the UK practice site. This is an independent study resource and is not affiliated with or endorsed by the Home Office.

## Features
- 144 original practice questions across six study topics.
- 24 randomly selected questions for a full mock test, with a 45-minute timer.
- 75% practice target (18/24), matching the official published pass mark.
- Answered questions are excluded from later sessions until the bank is exhausted. At the end of a cycle, a fresh cycle begins and previous scores remain saved.
- Quick 10-question practice, topic practice, searchable bank, explanations, review, score history and local progress.
- No account and no AI call for each question. Progress is stored in the browser.

## Automatic source checks
- The site checks the public GOV.UK Content API (at most once every six hours per browser).
- GitHub Actions checks the same official endpoint weekly and updates `data/source-status.json`.
- A connected web monitor searches for official GOV.UK, Home Office and TSO changes each Monday at 08:00 Europe/London.

These checks verify official source freshness. They do not expose or copy live test questions. The Home Office does not publish the real exam question bank, so questions here are independently written practice questions, not official or leaked exam questions. If an official source changes, facts should be reviewed before practice questions are revised.

## Publish
The `deploy-pages.yml` workflow builds and deploys the root site to GitHub Pages whenever a commit is pushed to `main`. If Pages is not enabled for this repository, open **Settings → Pages** once and select **GitHub Actions** as the build and deployment source.

## Add more questions
The question bank is embedded in `index.html` in `window.LIFE_UK_QUESTIONS`. Add original questions with unique IDs, a topic name, a question, four options, the zero-based correct answer index and a short explanation. The app reads the array dynamically, so the interface does not need to change as the bank grows.
