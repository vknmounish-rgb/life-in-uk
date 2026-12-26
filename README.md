# Life in UK Test

A free, static Life in the UK practice-test website with 144 original practice questions. It uses original multiple-choice practice questions based on public information and common topics covered by the official handbook. It is independent and is not an official UK government service.

## Features

- Random tests of up to 24 unique questions.
- 45-minute timer and 75% practice pass target.
- Questions already answered are excluded from later tests for the current question-bank cycle.
- Unanswered questions remain available. When fewer than 24 questions remain, the final set contains only the unseen questions instead of repeating answered ones.
- Once every question in the bank has been answered, the user can start a fresh cycle.
- Progress, active test answers and test history are saved in the browser's local storage.
- Topic practice, results, answer explanations and progress summaries.
- No server, account, API key or paid service required.

## Run locally

Open `index.html` in a modern browser, or serve this folder with any static file server.

## Add more questions

Edit `questions.js` and add objects to `window.LIFE_UK_QUESTIONS`. Each object must have:

```js
{
  id: "unique-id",
  topic: "British history",
  q: "Question text?",
  a: ["Option A", "Option B", "Option C", "Option D"],
  c: 0,
  e: "A short explanation of the correct answer."
}
```

`c` is the zero-based index of the correct option. Keep IDs unique. The app will include new questions automatically.

## Publish with GitHub Pages

In the repository settings, open **Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save. GitHub Pages will publish the static site.

## Official reference

- [GOV.UK — Life in the UK Test](https://www.gov.uk/life-in-the-uk-test)
- [GOV.UK — What happens at the test](https://www.gov.uk/life-in-the-uk-test/what-happens-test)

The official test has 24 questions, 45 minutes and a 75% pass mark. Use the current official *Life in the United Kingdom: A Guide for New Residents* handbook as the main study source. The practice questions in this repository are independently written and are not reproduced official questions.