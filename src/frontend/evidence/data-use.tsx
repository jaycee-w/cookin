import Link from 'next/link';
import { AI_PERMISSION } from '@/frontend/common/result-copy';

export function ModelDataUseNotice() {
  return <p className="caption">Your chat, draft and the excerpts the AI may read are sent to the AI model for analysis.</p>;
}

export function DataUse({ workspace }: { workspace?: string }) {
  return <details className="data-use caption">
    <summary>How your data is used</summary>
    <p>Files are parsed on this device. Cookin’ stores the excerpts you save and the decision records you choose to save, protected by workspace access controls.</p>
    <ModelDataUseNotice />
    <p>Each file’s “{AI_PERMISSION}” setting is saved in the workspace. You can change it in Manage evidence before sending a message.</p>
    <p>Public research sends search-query text, not uploaded documents. Shared reports exclude source excerpts and quoted chat statements.</p>
    {workspace && <Link href={'/workspace/' + workspace + '/settings#ai'}>AI settings</Link>}
  </details>;
}
