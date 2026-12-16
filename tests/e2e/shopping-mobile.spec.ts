import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !local.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Shopping UI checks require local Supabase.");
}
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

test("store lists, weekly reminders, scan entry, budget and offline recovery", async ({ baseURL, page }, info) => {
  if (!baseURL || !local.test(baseURL)) throw new Error("A local app server is required.");
  test.setTimeout(120_000);
  const email = randomUUID() + "@example.invalid";
  const password = randomUUID();
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const checkBalance = async () => {
    await button("Menu openen").tap();
    await page.getByRole("menuitem", { name: "Budget", exact: true }).tap();
    const budget = page.getByRole("dialog", { name: "Budget" });
    await expect(budget.getByText(/246,75/)).toBeVisible();
    // The balance can render before the menu has handed focus to the dialog.
    // Use the phone's close control and wait for the modal to release the list.
    const close = budget.getByRole("button", { name: "Sluiten" });
    await expect(close).toBeFocused();
    await close.tap();
    await expect(budget).toHaveCount(0);
  };
  try {
    await page.goto("/");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Wachtwoord", { exact: true }).fill(password);
    await button("Inloggen").tap();
    await page.getByLabel("Familie Naam").fill("De buren");
    await button("Familie Aanmaken").tap();
    await button("Boodschappen").tap();
    await button("Paars").tap();
    await button("Ster").tap();
    await page.getByLabel(/Maandbudget/).fill("250");
    await button("Voorkeuren opslaan").tap();
    await expect(page.locator('[data-family-color=violet] > header')).toBeVisible();
    // Let the closing list dialog unmount before interacting with its next instance.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await button("Boodschappen").tap();
    await page.getByLabel("Nieuwe lijst").fill("Markt");
    await button("Lijst aanmaken").tap();
    await expect(button("Markt")).toBeVisible();
    await button("Scan").tap();
    await page.getByPlaceholder("8 of 12 tot 14 cijfers").fill("12345670");
    await page.getByLabel("Productnaam").fill("Peren");
    await page.getByPlaceholder("0,00").fill("3,25");
    await page.getByRole("dialog").getByRole("button", { name: "Toevoegen" }).tap();
    await expect(button("Peren afvinken")).toBeVisible();
    await button("Menu openen").tap();
    await page.getByRole("menuitem", { name: "Tips", exact: true }).tap();
    await page.getByLabel("Wekelijks product").selectOption({ label: "Peren" });
    await button("Wekelijkse suggestie instellen").tap();
    await expect(page.getByText("Wekelijkse suggestie ingesteld.")).toBeVisible();
    await page.keyboard.press("Escape");
    await button("Winkelmodus").tap();
    await expect(page.getByRole("heading", { name: "Groente en fruit" })).toBeVisible();
    await expect(button("Peren afvinken")).toHaveCSS("height", "56px");
    await info.attach("Winkelmodus", { body: await page.screenshot(), contentType: "image/png" });
    await button("Peren afvinken").tap();
    await expect(button("Peren afvinken ongedaan maken")).toBeVisible();
    await button("Stop winkelmodus").tap();
    await checkBalance();
    // Choosing a suggestion must preserve the purchase it came from.
    await page.getByPlaceholder("Voeg een item toe...").fill("Per");
    await button("Peren").tap();
    await expect(button("Peren afvinken")).toBeVisible();
    await expect(button("Peren afvinken ongedaan maken")).toBeVisible();
    await checkBalance();
    await button("Markt").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Boodschappen", exact: true }).tap();
    await expect(button("Peren afvinken ongedaan maken")).toHaveCount(0);
    await button("Boodschappen").tap();
    await button("Markt").tap();
    await expect(button("Peren afvinken ongedaan maken")).toBeVisible();
    if (process.env.E2E_PRODUCTION_BUILD) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      await page.reload();
      await expect(button("Markt")).toBeVisible();
      await page.context().setOffline(true);
      await page.reload();
      await expect(button("Markt")).toBeVisible();
      await page.getByPlaceholder("Voeg een item toe...").fill("Melk");
      await button("Voeg toe (Melk)").tap();
      await expect(button("Melk afvinken")).toBeVisible();
      await page.context().setOffline(false);
      await expect.poll(async () => {
        const rows = await admin.from("grocery_items").select("name,list_id").eq("added_by", id);
        return rows.data?.length === 3 && !!rows.data[0].list_id &&
          rows.data.every(row => row.list_id === rows.data![0].list_id);
      }).toBe(true);
    }
  } finally {
    await page.context().setOffline(false);
    await admin.from("families").delete().eq("created_by", id);
    await admin.auth.admin.deleteUser(id);
  }
});
