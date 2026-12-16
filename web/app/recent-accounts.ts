/** [Tài khoản gần đây] Lưu và đọc danh sách tên đăng nhập gần nhất trên trình duyệt. */

const STORAGE_KEY = "gm_recent_accounts";
const MAX_RECENT_ACCOUNTS = 5;

export function getRecentAccounts(): string[] {
  if (typeof window === "undefined") return [];

  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((account): account is string => typeof account === "string")
      .map((account) => account.trim())
      .filter(Boolean)
      .slice(0, MAX_RECENT_ACCOUNTS);
  } catch {
    return [];
  }
}

export function rememberAccount(account: string): string[] {
  const cleanAccount = account.trim();
  const accounts = cleanAccount
    ? [
        cleanAccount,
        ...getRecentAccounts().filter(
          (recent) => recent.toLocaleLowerCase() !== cleanAccount.toLocaleLowerCase(),
        ),
      ].slice(0, MAX_RECENT_ACCOUNTS)
    : getRecentAccounts();

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // Keep the current login flow working if browser storage is unavailable.
  }

  return accounts;
}
