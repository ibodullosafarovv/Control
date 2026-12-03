import { useEffect, useState } from 'react';

interface Message {
  type: 'success' | 'info' | 'error';
  message: string;
}

export function useTemporaryMessage() {
  const [message, setMessage] = useState<Message | null>(null);

  useEffect(() => {
    if (!message) return;

    const timeout = window.setTimeout(() => {
      setMessage((current) => current === message ? null : current);
    }, message.type === 'error' ? 8000 : 4000);

    return () => window.clearTimeout(timeout);
  }, [message]);

  return [message, setMessage] as const;
}
