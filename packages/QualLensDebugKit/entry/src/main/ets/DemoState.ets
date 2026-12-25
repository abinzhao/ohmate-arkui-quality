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
  @Trace labResultKind: string = '';
  @Trace labStatus: string = '';
  @Trace labRunning: boolean = false;
  @Trace labTick: number = 0;

  environmentLabel(id: string = this.environment): string {
    if (id === 'test') { return this.english ? 'Test' : '测试'; }
    if (id === 'staging') { return this.english ? 'Staging' : '预发'; }
    if (id === 'prod') { return this.english ? 'Production' : '线上'; }
    return this.english ? 'Local' : '本地';
  }
}
