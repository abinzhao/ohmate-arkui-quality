import runtimePlatformTest from './RuntimePlatform.test';
import inputFocusTest from './InputFocus.test';

export default function testsuite(): void {
  runtimePlatformTest();
  inputFocusTest();
}
