import { uiMaterial } from '@kit.ArkUI';

@ComponentV2
struct MaterialConflictCase {
  build() {
    /*QUALLENS:ARKUI-SYSTEM-MATERIAL-CONFLICT*/
Column()
      .systemMaterial(new uiMaterial.ImmersiveMaterial())
      .backgroundColor(Color.Transparent)
/*QUALLENS:END*/
  }
}