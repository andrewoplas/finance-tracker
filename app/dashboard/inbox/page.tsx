import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { PageHeading } from '@/components/layout/page-heading';
import { ActivityTabs } from '@/components/layout/activity-tabs';
import { SmsWorkspace } from '@/components/sms/sms-workspace';
import { QuickLogWorkspace } from '@/components/sms/quick-log-workspace';

export default function ToReviewPage() {
  return <div className="brand-page inbox-page space-y-6">
    <PageHeading title="Activity" description="One place for anything waiting on you before it counts toward spending." />
    <Suspense><ActivityTabs /></Suspense>
    <Link className="review-link surface" href="/dashboard?view=transactions&filter=pending"><span>Transactions that need a quick look</span><ChevronRight size={16} aria-hidden="true" /></Link>
    <div className="surface"><SmsWorkspace /></div>
    <div className="surface"><QuickLogWorkspace /></div>
  </div>;
}
