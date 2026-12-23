import { describe, it, expect } from '@ohos/hypium';
import networkFallbackSuite from './NetworkFallback.test';

export default function testsuite(): void {
  describe('QualLensEntryTest', () => {
    it('arithmeticBaseline', 0, () => {
      expect(1 + 1).assertEqual(2);
    });
    it('mockWildcardMatchesOwnedEndpoint', 0, async () => {
      const kit = await import('@quallens/debug-kit');
      expect(kit.wildcardMatch('/api/*', '/api/items')).assertTrue();
    });
    it('mockWildcardRejectsUnrelatedEndpoint', 0, async () => {
      const kit = await import('@quallens/debug-kit');
      expect(kit.wildcardMatch('/api/*', '/private/items')).assertFalse();
    });
  });
  networkFallbackSuite();
}
