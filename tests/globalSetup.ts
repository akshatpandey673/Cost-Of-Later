import { execSync } from "node:child_process";

export default async function globalSetup(): Promise<void> {
  execSync("npx prisma db push --force-reset --skip-generate", {
    cwd: process.cwd(),
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: "file:./test.db", PRISMA_HIDE_UPDATE_MESSAGE: "1" }
  });
}
