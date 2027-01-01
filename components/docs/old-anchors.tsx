'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** The docs were one long page until January 2027; its #section links now have their own pages. */
const moved: Record<string, string> = {
  connect: '/docs/assistants/connect', tools: '/docs/assistants/tools', budgets: '/docs/assistants/budgets',
  rest: '/docs/api', spending: '/docs/widgets', 'budgets-widget': '/docs/widgets/budgets',
  'stats-widget': '/docs/widgets/stats', workspace: '/docs/app/log-entries',
};

export function OldAnchors() {
  const router = useRouter();
  useEffect(() => {
    const target = moved[window.location.hash.slice(1)];
    if (target) router.replace(target);
  }, [router]);
  return null;
}
