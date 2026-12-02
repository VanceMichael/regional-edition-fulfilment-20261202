# 印制及地区交付
proofs.json 以刊期、地区、内容摘要、纸型和校样状态关联。校样批注可以约束特定广告或栏目。press.json 的时段为左闭右开，maxGood 为已扣正常调机损耗的最大良品量。共版时仍受实际联合机时，groupId 是经厂确认可共版的纸型、面数及内容页组。如独立报刊使用共享纸卷，中途改版有停机 changeMinutes。设备剩余能力与纸张实物能否领用须核对各自范围。
厂端 `print-facts.ndjson` 给 order、edition、trialProof、pressSlot、bundle、sheets、operation、at。ACCEPTED 是履约承诺，PRINTED 是实际完印，QUARANTINE 是尚未出厂，RELEASED 是允许送出。发行方按 delivery.csv 给 route、bundle、edition、district、outcome、copies、stateAt。印厂允许出厂与报摊允许销售是两种证据。错区、晚达、退回的报纸不计原地区有效广告交付。已印物件可改送同一内容合法地区，需另外有实际签收。

纯印制时的有效产出率从 maxGood 与完整时段的比例取得，向下取整到张。已实际承诺的量继续占用机时和纸。改版后有上下机和复核，按换版分钟占机时，原联版在同一窗分开印时也须明确拆版部分的使用量。发车只接印厂已释放且允许在该地区卖的量。
