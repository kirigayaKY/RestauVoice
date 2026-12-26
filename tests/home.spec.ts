import { expect, test } from "@playwright/test";

test("homepage displays the RestauVoice experience", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("RestauVoice");
  await expect(
    page.getByRole("heading", {
      name: "Vos appels sont pris. Vos commandes aussi.",
    }),
  ).toBeVisible();
  await expect(page.getByText("Assistant vocal pour restaurants")).toBeVisible();
  await expect(page.getByRole("link", { name: "Vérifier le système" })).toBeVisible();
});

test("health endpoint reports a configured database", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.ok()).toBeTruthy();
  await expect(response.json()).resolves.toEqual({
    status: "ok",
    service: "RestauVoice",
    databaseConfigured: true,
  });
});

test("status page displays health in a styled interface", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Vérifier le système" }).click();

  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByText("Système opérationnel")).toBeVisible();
  await expect(page.getByText("RestauVoice").last()).toBeVisible();
  await expect(page.getByText("Connectée")).toBeVisible();
  await expect(page.getByRole("button", { name: "Relancer la vérification" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Revenir à l’accueil" })).toBeVisible();
});
