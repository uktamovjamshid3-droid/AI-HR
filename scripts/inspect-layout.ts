import { chromium } from "@playwright/test";
const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
await page.goto("http://localhost:5180");
await page.getByRole("heading", { name: /На ваших условиях/ }).waitFor();
await page.evaluate(() => {
  document.documentElement.style.fontSize = "32px";
});
console.log(
  await page.evaluate(() => ({
    viewport: innerWidth,
    width: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll("main *")]
      .map((el) => ({
        name: `${el.tagName}.${el.className}`,
        right: el.getBoundingClientRect().right,
        width: el.getBoundingClientRect().width,
      }))
      .filter((el) => el.right > innerWidth + 1),
  })),
);
await browser.close();
