import {DurableObject} from "cloudflare:workers";

export class ReaderAccess extends DurableObject {
  private get sql() {
    return this.ctx.storage.sql;
  }

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    this.sql.exec("CREATE TABLE IF NOT EXISTS readers (email TEXT PRIMARY KEY, google_sub TEXT)");
  }

  list() {
    return this.sql.exec<{email: string}>("SELECT email FROM readers ORDER BY email").toArray().map(reader => reader.email);
  }

  grant(email: string) {
    this.sql.exec("INSERT INTO readers (email) VALUES (?) ON CONFLICT(email) DO NOTHING", email);
  }

  revoke(email: string) {
    this.sql.exec("DELETE FROM readers WHERE email = ?", email);
  }

  permits(email: string, subject: string, signingIn: boolean) {
    if (signingIn) {
      this.sql.exec("UPDATE readers SET google_sub = ? WHERE email = ? AND google_sub IS NULL", subject, email);
    }
    return this.sql.exec("SELECT 1 FROM readers WHERE email = ? AND google_sub = ?", email, subject).toArray().length > 0;
  }
}
