import { systemDateTime } from '@kit.BasicServicesKit';

export class DemoLaunch {
  static wallTime: number = Date.now();
  static uptime: number = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
}

@ObservedV2
export class DemoState {
  @Trace counter: number = 0;
  @Trace english: boolean = false;
  @Trace enabled: boolean = false;
  @Trace testingReady: boolean = false;
  @Trace ready: boolean = false;
  @Trace busy: boolean = false;
  @Trace environment: string = 'local';
  @Trace status: string = '';
  @Trace repositoryValue: string = '';
  @Trace repositoryOrigin: string = '';
  @Trace requestReceipt: string = '';
  @Trace labStatus: string = '';
  @Trace labRunning: boolean = false;
  @Trace labTick: number = 0;
}
