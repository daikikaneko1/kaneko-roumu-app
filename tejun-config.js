// 作業手順書メーカー：公開してよい設定だけ。レベル1（管理者全員）用の合言葉・鍵。
// 労務・名簿・予実（レベル2〜）の合言葉と分けるため、手順書のマスタは別の非公開リポジトリ kaneko-tejun-data に置き、
// そのリポジトリだけに絞った GitHub トークンを「手順書の合言葉」で暗号化して encToken に入れる（setup.html で作る）。
// encToken が null の間は、今までどおり労務と同じ合言葉・鍵・置き場所（config.js / kaneko-roumu-data）で動く。
export default {
  owner: 'daikikaneko1',
  repo: 'kaneko-tejun-data',
  branch: 'main',
  path: 'data/tejun/master.json',
  encToken: {"v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":"8gpnzds82TcZ+dFf4TLhcA==","iv":"bdrxVnB8//NoahgS","ct":"8YRVMfj0pUorT6Ayi2NZjwFkOM9ie9Nimj/iaH0f/oj+MHRxpoU8/UqvN3hWj0SCQY1laC2BAQicfIyjpQF+L1BXcDgZhdvJ0rGEW6AgSs+GiLzSBsRwoBrgTR2AH0H6VuzcMX4hAgKUSXelFw=="},
};
