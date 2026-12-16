"use client";

import { useId, useState, type ChangeEvent } from "react";

interface RecentAccountInputProps {
  value: string;
  recentAccounts: string[];
  onChange: (value: string) => void;
}

export default function RecentAccountInput({
  value,
  recentAccounts,
  onChange,
}: RecentAccountInputProps) {
  const [isOpen, setIsOpen] = useState(false);
  const listId = useId();

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value);
  }

  return (
    <div style={{ position: "relative" }}>
      <input
        type="text"
        required
        autoComplete="off"
        value={value}
        onChange={handleChange}
        onFocus={() => setIsOpen(true)}
        onClick={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen && recentAccounts.length > 0}
        aria-haspopup="listbox"
        aria-controls={listId}
      />
      {isOpen && recentAccounts.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label="Tài khoản đăng nhập gần đây"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 1100,
            background: "#fff",
            border: "1px solid #d5dbd1",
            borderRadius: 8,
            boxShadow: "0 8px 24px rgba(18, 30, 22, 0.14)",
            padding: 6,
          }}
        >
          <div style={{ padding: "5px 8px", color: "#667268", fontSize: 10 }}>
            Tài khoản đăng nhập gần đây · không lưu mật khẩu
          </div>
          {recentAccounts.map((account) => (
            <button
              key={account}
              type="button"
              role="option"
              aria-selected={value === account}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(account);
                setIsOpen(false);
              }}
              style={{
                display: "block",
                width: "100%",
                border: 0,
                borderRadius: 5,
                background: "transparent",
                color: "#203328",
                cursor: "pointer",
                padding: "9px 10px",
                textAlign: "left",
                fontSize: 12,
              }}
            >
              👤 {account}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
