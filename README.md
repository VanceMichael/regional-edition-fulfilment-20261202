# 分地区印制与发行
地区、经销商和广告合同均为联调时使用的虚构资料。
[印制与交付](contracts/press.md) 说明印厂和发行回报，[广告与结款](contracts/booking.md) 约定签约、补刊和收款凭据。
使用 Node.js 22，运行 `npm test` 检查纸型、校样、签收和合同数据。

## 履约服务（src/）
`FulfilmentService` 汇总各家分别提供的印版、厂方承接、车次签收与结款资料，
在已印实物不可重来的前提下接着办理本期业务：

- `contractReport(id)`：广告合同的有效投递、未履约份额与可用补刊/折价上限；
  折价与补刊承诺累计不超过实际未兑现部分。
- `assessQuote(edition, copies)` / `assessChangeover(slot, dropped)`：改期或换地区前
  核对机台纸路、换版窗口与有效分发能力；改版后原拼版其余版段能否先印完单列换版分钟。
- `planAssembly` / `confirmAssembly`：核定内页折进另一地区当天新版封面的替代拼装，
  纸数、机时与送达截点独立核对，同一实物数量不被重复使用。
- `recordPrintFact` / `recordDelivery` / `recordHandover`：外部记录只追加不改写，
  晚到的拒收或错区签收不影响已有印刷事实。
- `traceEdition(id)` / `newsstandOutlook()`：从一次换版查到实印、有效签收与仍可调度的实物。
- `settlement()`：广告账、印厂账与纸厂退款分头形成，金额以 XEN 最小单位记，
  分摊尾差归份额最大的一项，各款项不互相抵销。
