import { tr } from '../../language';
import type { BlockerHelperStatus } from '../../types';

type SetupApi = Pick<NonNullable<Window['controlAPI']>, 'getBlockerHelperStatus' | 'installBlockerHelper'>;

export async function readWebsiteBlockingStatus(api: SetupApi | undefined): Promise<BlockerHelperStatus> {
  if (!api?.getBlockerHelperStatus) throw new Error(tr("Website blocking setup is available in the desktop app."));
  return api.getBlockerHelperStatus();
}

export async function installWebsiteBlocking(api: SetupApi | undefined): Promise<{ status: BlockerHelperStatus; error?: string }> {
  if (!api?.installBlockerHelper) throw new Error(tr("Website blocking setup is available in the desktop app."));
  const result = await api.installBlockerHelper();
  const status = await readWebsiteBlockingStatus(api);
  return { status, error: result.success && status.ready ? undefined : result.error || tr("Setup was not completed. Please try again.") };
}
