import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { camille, hugo, lea, sam } from "../harness/people.mjs";

// Chat in a browser, on the local Chest of the tests: two members live at
// once, the phone, dark, French, keyboard; axe on every screen. With
// CHAT_SCREENS set, the screens are saved there.

const local = process.env["CHAT_URL"]!;
const seeded = JSON.parse(process.env["CHAT_SEED"]!) as { design: number; board: number; general: number; dm: number; kickoff: number };
const screens = process.env["CHAT_SCREENS"];
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

async function as(browser: Browser, member: { id: string }, options: Parameters<Browser["newContext"]>[0] = {}, to = ""): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.on("pageerror", error => { throw error; });
  page.on("response", response => { if (response.status() >= 400) console.log("HTTP", response.status(), response.url()); });
  await page.goto(`${local}/__as/${member.id}?to=${encodeURIComponent(to)}`);
  await expect(page.locator("#app .sidebar")).toBeAttached();
  return { context, page };
}

async function shot(page: Page, name: string) {
  if (screens) await page.screenshot({ path: `${screens}/${name}.png` });
}

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations.map(v => `${label}: ${v.id} — ${v.nodes.map(n => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

const row = (page: Page, name: string) => page.locator(".sidebar .side-row", { hasText: name });

test("two members talk live: typing, a message, a reaction, a thread also sent to the channel", async ({ browser }) => {
  const a = await as(browser, camille, {}, `/c/${seeded.design}`);
  const b = await as(browser, sam, {}, `/c/${seeded.design}`);
  await expect(a.page.getByRole("heading", { level: 1, name: "design" })).toBeVisible();
  await expect(a.page.getByText("Thursday review: tiles, contrast, counts")).toBeVisible();
  await shot(a.page, "desktop-light-en-conversation");
  await axe(a.page, "conversation");

  // Sam types: Camille sees it.
  const box = b.page.getByRole("combobox", { name: "Message #design" });
  await box.fill("Shipping the tiles");
  await expect(a.page.getByText("Sam Taylor is typing…")).toBeVisible();
  await box.press("Enter");
  const live = a.page.locator("article", { hasText: "Shipping the tiles" });
  await expect(live).toBeVisible();
  await expect(b.page.locator("article", { hasText: "Shipping the tiles" })).toHaveCount(1);

  // Camille reacts from the message's toolbar: Sam sees it.
  await live.hover();
  await live.getByRole("toolbar").getByRole("button", { name: "👍", exact: true }).click();
  await expect(b.page.locator("article", { hasText: "Shipping the tiles" }).getByRole("button", { name: /Camille Martin reacted with 👍/u })).toBeVisible();

  // Camille answers in a thread and sends it to the channel too.
  await live.hover();
  await live.getByRole("button", { name: "Reply in thread" }).click();
  const thread = a.page.getByRole("complementary", { name: "Thread" });
  await expect(thread).toBeVisible();
  await thread.getByRole("combobox", { name: "Reply…" }).fill(`Great, *thanks* <@${sam.id}> :tada:`);
  await thread.getByRole("checkbox", { name: "Also send to #design" }).check();
  await thread.getByRole("combobox", { name: "Reply…" }).press("Enter");
  await expect(thread.getByText("Great, thanks")).toBeVisible();
  const samsCopy = b.page.locator("article", { hasText: "Great, thanks" });
  await expect(samsCopy.getByText("replied to a thread:")).toBeVisible();
  await expect(b.page.locator("article", { hasText: "Shipping the tiles" }).getByRole("button", { name: /1 reply/u })).toBeVisible();
  await shot(a.page, "desktop-light-en-thread");
  await axe(a.page, "thread");

  // Sam writes elsewhere, mentioning Camille: her sidebar counts it at once.
  await b.page.evaluate(async ([general, camilleId]) => {
    await fetch(`/chest/api/conversations/${general}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: `Lunch? <@${camilleId}>` }) });
  }, [seeded.general, camille.id] as const);
  await expect(row(a.page, "general").locator(".badge")).toHaveText("1");
  await a.context.close();
  await b.context.close();
});

test("a private channel made in the dialog reaches its member live, and taking them out closes it", async ({ browser }) => {
  const a = await as(browser, camille);
  const b = await as(browser, sam);
  await a.page.getByRole("button", { name: "Create a channel" }).click();
  await a.page.getByRole("menuitem", { name: "Create a channel" }).click();
  const dialog = a.page.getByRole("dialog", { name: "Create a channel" });
  await dialog.getByLabel("Name").fill("launch plan");
  await dialog.getByRole("radio", { name: /Private/u }).check();
  await dialog.getByRole("textbox", { name: "Add people" }).fill("Sam");
  await dialog.getByRole("option", { name: /Sam Taylor/u }).click();
  await shot(a.page, "desktop-light-en-create");
  await axe(a.page, "create dialog");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(a.page.getByRole("heading", { level: 1, name: "launch-plan" })).toBeVisible();
  await expect(row(b.page, "launch-plan")).toBeVisible();
  await a.page.getByRole("combobox", { name: "Message #launch-plan" }).fill("Only the two of us here.");
  await a.page.getByRole("combobox", { name: "Message #launch-plan" }).press("Enter");
  await row(b.page, "launch-plan").click();
  await expect(b.page.locator("article", { hasText: "Only the two of us here." })).toBeVisible();

  // Its creator makes it confidential, then takes Sam out: his page loses it.
  await a.page.getByRole("button", { name: "Details", exact: true }).click();
  const details = a.page.getByRole("complementary", { name: "Details" });
  await details.getByText("Confidential: no preview in notifications").click();
  await expect(details.getByRole("checkbox", { name: /^Confidential/u })).toBeChecked();
  await expect(details.getByText("Notifications say only who wrote and where")).toBeVisible();
  await shot(a.page, "desktop-light-en-details");
  await axe(a.page, "details");
  await details.getByRole("tab", { name: /Members/u }).click();
  await details.locator("li", { hasText: "Sam Taylor" }).getByRole("button", { name: "Remove" }).click();
  await expect(row(b.page, "launch-plan")).toHaveCount(0);
  await expect(b.page.getByText("This conversation doesn't exist or you no longer have access to it.")).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("the keyboard and the views: Cmd-K, search, Activity, Later, Threads, Browse, emoji, status", async ({ browser }) => {
  const a = await as(browser, camille);
  await a.page.keyboard.press("ControlOrMeta+k");
  const switcher = a.page.getByRole("dialog", { name: "Jump to a conversation, a person or a view" });
  await expect(switcher).toBeVisible();
  await a.page.keyboard.type("boa");
  await shot(a.page, "desktop-light-en-switcher");
  await axe(a.page, "switcher");
  await a.page.keyboard.press("Enter");
  await expect(a.page.getByRole("heading", { level: 1, name: "board" })).toBeVisible();

  await a.page.keyboard.press("ControlOrMeta+g");
  const search = a.page.getByRole("searchbox", { name: "Search messages" });
  await search.fill("budget draft");
  await search.press("Enter");
  await expect(a.page.getByText("1 result")).toBeVisible();
  expect(await a.page.evaluate(() => (CSS as unknown as { highlights: Map<string, Set<unknown>> }).highlights.get("found")?.size ?? 0)).toBeGreaterThan(0);
  await shot(a.page, "desktop-light-en-search");
  await axe(a.page, "search");

  await a.page.keyboard.press("ControlOrMeta+Shift+m");
  await expect(a.page.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect(a.page.locator(".item").first()).toBeVisible();
  await shot(a.page, "desktop-light-en-activity");
  await axe(a.page, "activity");
  await a.page.keyboard.press("ControlOrMeta+Shift+s");
  await expect(a.page.getByRole("heading", { name: "Later" })).toBeVisible();
  await expect(a.page.locator(".later-item").first()).toBeVisible();
  await shot(a.page, "desktop-light-en-later");
  await axe(a.page, "later");
  await a.page.keyboard.press("ControlOrMeta+Shift+t");
  await expect(a.page.locator(".thread-item").first()).toBeVisible();
  await shot(a.page, "desktop-light-en-threads");
  await axe(a.page, "threads");
  await a.page.keyboard.press("ControlOrMeta+Shift+l");
  await expect(a.page.getByRole("button", { name: /sales/u })).toBeVisible();
  await shot(a.page, "desktop-light-en-browse");
  await axe(a.page, "browse");

  await a.page.goto(`${local}/chest/c/${seeded.design}`);
  const kickoff = a.page.locator(`article[data-message="${seeded.kickoff}"]`);
  await kickoff.hover();
  await kickoff.getByRole("toolbar").getByRole("button", { name: "Add reaction" }).click();
  await expect(a.page.getByRole("dialog", { name: "Emoji" })).toBeVisible();
  await a.page.keyboard.type("rocket");
  await shot(a.page, "desktop-light-en-emoji");
  await axe(a.page, "emoji picker");
  await a.page.keyboard.press("Enter");
  await expect(kickoff.getByRole("button", { name: /reacted with 🚀/u })).toBeVisible();

  await a.page.keyboard.press("ControlOrMeta+Shift+y");
  const status = a.page.getByRole("dialog", { name: "Set a status" });
  await status.getByRole("textbox", { name: "What's your status?" }).fill("Deep work");
  await shot(a.page, "desktop-light-en-status");
  await axe(a.page, "status");
  await status.getByRole("button", { name: "Save" }).click();
  await expect(a.page.locator(".side-me")).toContainText("Deep work");

  await a.page.keyboard.press("ControlOrMeta+/");
  await expect(a.page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await a.page.keyboard.press("Escape");
  await expect(a.page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await a.context.close();
});

test("dark, as the device says", async ({ browser }) => {
  const a = await as(browser, camille, { colorScheme: "dark" }, `/c/${seeded.design}/t/${seeded.kickoff}`);
  await expect(a.page.getByRole("complementary", { name: "Thread" })).toBeVisible();
  await shot(a.page, "desktop-dark-en-thread");
  await axe(a.page, "dark thread");
  await a.page.goto(`${local}/chest/c/${seeded.dm}`);
  await expect(a.page.locator("article", { hasText: "Do you have five minutes" })).toBeVisible();
  await shot(a.page, "desktop-dark-en-direct");
  await axe(a.page, "dark direct");
  await a.context.close();
});

test("in French, the whole page", async ({ browser }) => {
  const a = await as(browser, lea, {}, `/c/${seeded.design}`);
  await expect(a.page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(a.page.getByRole("combobox", { name: "Écrire à #design" })).toBeVisible();
  await expect(a.page.getByText("Aujourd'hui").first()).toBeVisible();
  await shot(a.page, "desktop-light-fr-conversation");
  await axe(a.page, "French");
  await a.page.getByRole("button", { name: "Détails", exact: true }).click();
  await a.page.getByRole("complementary", { name: "Détails" }).getByRole("tab", { name: /Membres/u }).click();
  await expect(a.page.getByRole("complementary", { name: "Détails" }).getByText("Robin Lee")).toBeVisible();
  await shot(a.page, "desktop-light-fr-details");
  await a.context.close();
});

test("on a phone: the list first, one pane at a time, actions on a long press", async ({ browser }) => {
  const a = await as(browser, camille, phone);
  await expect(a.page.getByRole("navigation", { name: "Conversations" })).toBeVisible();
  await expect(a.page.getByRole("main")).toBeHidden();
  await shot(a.page, "phone-light-en-list");
  await axe(a.page, "phone list");
  await row(a.page, "design").click();
  await expect(a.page.getByRole("heading", { level: 1, name: "design" })).toBeVisible();
  await expect(a.page.getByRole("navigation", { name: "Conversations" })).toBeHidden();
  const agenda = a.page.locator("article", { hasText: "review agenda" });
  await expect(agenda.getByText("Robin Lee")).toBeVisible();
  await shot(a.page, "phone-light-en-conversation");
  await axe(a.page, "phone conversation");
  // A long press shows the message's actions.
  const box = await agenda.boundingBox();
  await agenda.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true, clientX: box!.x + 40, clientY: box!.y + 10 });
  const sheet = a.page.getByRole("menu", { name: "Message actions" });
  await expect(sheet.getByRole("menuitem", { name: "Reply in thread" })).toBeVisible();
  await shot(a.page, "phone-light-en-actions");
  await axe(a.page, "phone actions");
  await sheet.getByRole("menuitem", { name: "Save for later" }).click();
  await expect(agenda.getByText("Saved for later")).toBeVisible();
  await a.page.locator(`article[data-message="${seeded.kickoff}"]`).getByRole("button", { name: /replies/u }).click();
  const thread = a.page.getByRole("complementary", { name: "Thread" });
  await expect(thread).toBeVisible();
  await shot(a.page, "phone-light-en-thread");
  await thread.getByRole("button", { name: "Back" }).click();
  await a.page.getByRole("main").getByRole("button", { name: "Back" }).click();
  await expect(a.page.getByRole("navigation", { name: "Conversations" })).toBeVisible();
  await a.context.close();

  const l = await as(browser, lea, phone);
  await expect(l.page.getByRole("navigation", { name: "Conversations" })).toBeVisible();
  await shot(l.page, "phone-light-fr-list");
  await l.context.close();

  const d = await as(browser, hugo, { ...phone, colorScheme: "dark" }, `/c/${seeded.general}`);
  await expect(d.page.getByRole("heading", { level: 1, name: "general" })).toBeVisible();
  await shot(d.page, "phone-dark-fr-conversation");
  await axe(d.page, "phone dark French");
  await d.context.close();
});
