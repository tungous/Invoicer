import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify as toYaml } from 'yaml';
import { DEMO_PROFILE } from '../core/demo';
import { openStore, type Store } from '../invoice/store';
import { hashPassword } from '../server/auth';

export interface StoredDesktopUser {
  username: string;
  passwordHash: string;
  dataDir: string;
}

interface UsersFile {
  users: StoredDesktopUser[];
}

const USERNAME_RE = /^[a-z0-9_-]{2,32}$/;

export function isValidUsername(username: string): boolean {
  return USERNAME_RE.test(username.trim().toLowerCase());
}

export class DesktopUserRegistry {
  private readonly usersFile: string;
  private readonly usersRoot: string;

  constructor(private readonly homeDir: string) {
    mkdirSync(homeDir, { recursive: true });
    this.usersRoot = join(homeDir, 'users');
    mkdirSync(this.usersRoot, { recursive: true });
    this.usersFile = join(homeDir, 'users.json');
  }

  private read(): UsersFile {
    if (!existsSync(this.usersFile)) return { users: [] };
    try {
      const parsed = JSON.parse(readFileSync(this.usersFile, 'utf8')) as Partial<UsersFile>;
      return { users: Array.isArray(parsed.users) ? parsed.users : [] };
    } catch {
      return { users: [] };
    }
  }

  private write(data: UsersFile): void {
    writeFileSync(this.usersFile, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      chmodSync(this.usersFile, 0o600);
    } catch {
      // ignore on filesystems that do not support POSIX chmod
    }
  }

  listAccounts(): { username: string; password: string; store: Store }[] {
    const data = this.read();
    return data.users.map((u) => ({
      username: u.username,
      password: u.passwordHash,
      store: openStore({ root: u.dataDir }),
    }));
  }

  hasUsers(): boolean {
    return this.read().users.length > 0;
  }

  createUser(opts: {
    username: string;
    password: string;
    issuerName?: string;
  }): { username: string; password: string; store: Store } {
    const username = opts.username.trim().toLowerCase();
    if (!isValidUsername(username)) {
      throw new Error('Uživatelské jméno musí mít 2–32 znaků (malá písmena, číslice, - nebo _).');
    }
    if (opts.password.length < 6) {
      throw new Error('Heslo musí mít alespoň 6 znaků.');
    }

    const data = this.read();
    if (data.users.some((u) => u.username === username)) {
      throw new Error(`Uživatel „${username}“ již existuje.`);
    }

    const dataDir = join(this.usersRoot, username);
    mkdirSync(dataDir, { recursive: true });
    const profilePath = join(dataDir, 'profile.yaml');
    if (!existsSync(profilePath)) {
      const displayName = opts.issuerName?.trim() || username;
      const profile = {
        ...DEMO_PROFILE,
        issuer: {
          ...DEMO_PROFILE.issuer,
          name: displayName,
          legal_name: displayName,
          wordmark: `* ${displayName.toUpperCase()}`,
        },
        bank: {
          ...DEMO_PROFILE.bank,
          beneficiary: displayName,
        },
      };
      writeFileSync(profilePath, toYaml(profile), 'utf8');
    }

    const passwordHash = hashPassword(opts.password);
    data.users.push({ username, passwordHash, dataDir });
    this.write(data);

    return {
      username,
      password: passwordHash,
      store: openStore({ root: dataDir }),
    };
  }
}
