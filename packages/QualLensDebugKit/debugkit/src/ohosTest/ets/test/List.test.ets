import runtimePlatformTest from './RuntimePlatform.test';
import deviceBusinessTest from './DeviceBusiness.test';
import inputFocusTest from './InputFocus.test';

export default function testsuite(): void {
  runtimePlatformTest();
  deviceBusinessTest();
  inputFocusTest();
}
