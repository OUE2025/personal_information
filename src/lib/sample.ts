export const sampleMemo = `【以下、すべて架空の検証用メモ】
12/20 14時〜14時45分、東京都テスト市見本町1-2-3の自宅へ訪問。利用者は佐藤花子さん、1950年1月1日生、76歳。連絡先は電話 090-0000-0000、メール hanako.sato@example.com。
主病名は右被殻出血後遺症。高血圧あり。要介護1。長女の佐藤美咲さん（1980年5月5日生）と同居。美咲さんの連絡先は 080-0000-0000、misaki.sato@example.com。
普段は杖で室内移動。排泄と食事は自立、更衣と入浴は一部見守り。本人は「できるだけ自宅で暮らしたい」。娘さんは「転ばないように気をつけながら、本人のやりたいことを続けてほしい」と話す。訪問看護と訪問介護を利用中。
本日、体温36.4、BP 128/76、P72、SpO2 97。熱なし、息苦しさなし。「今日は足がちょっと重いけど、庭を見たい」と本人。会話ははっきり。右足が少し動かしにくい。杖で室内歩行、立ち上がり時に少しふらつくので横について見守り。
服薬カレンダー確認、飲み忘れなし。歩く時は急がないよう説明。娘さんにも見守り方を伝えた。訪問内容は担当看護師の田中由美（職員番号 NS-TEST-017）が記録。主治医は見本総合病院の山田太郎医師。ケアマネジャーは鈴木恵さん。
【確認テスト用の書き残し】名前の読みは「さとう はなこ」（漢字は別紙）。住所は「みどり台の白い門の家」。電話は「ぜろきゅうぜろ・よんごろくなな・はちきゅうぜろいち」と口頭で聞いた。
全体として大きな変化なし。転倒に気をつけつつ、無理のない範囲で日中動いてもらう。次回は12/27予定。`;

export type Finding = {
  infoType: string;
  count: number;
  likelihood?: string;
};

export type DeidentifyResult = {
  maskedText: string;
  findings: Finding[];
  mode: "demo" | "google-cloud";
  demoReplacements?: Array<{ token: string; value: string }>;
};

export type ReportDrafts = {
  recordI: string;
  recordII: string;
  mode: "demo" | "vertex-ai" | "google-cloud";
  sourceText?: string;
  demoReplacements?: Array<{ token: string; value: string }>;
};
