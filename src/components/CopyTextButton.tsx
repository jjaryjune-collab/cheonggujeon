"use client";

import { useState } from "react";

interface CopyTextButtonProps {
  text: string;
  label: string;
  copiedLabel?: string;
  className?: string;
}

/** 클립보드 복사만 한다. 어디로도 전송하지 않는다. */
export default function CopyTextButton({ text, label, copiedLabel = "복사됨", className = "btn btnSmall" }: CopyTextButtonProps) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleCopy() {
    setFailed(false);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(helper);
        if (!ok) throw new Error("copy failed");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={handleCopy}>
        {copied ? copiedLabel : label}
      </button>
      {failed ? (
        <span className="fine" role="alert">
          클립보드에 복사하지 못했습니다. 아래 문구를 직접 선택해 복사해 주세요.
        </span>
      ) : null}
    </>
  );
}
