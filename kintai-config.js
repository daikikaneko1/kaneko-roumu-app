// 名簿の出勤・有給（クラフトバンクから Mac mini が毎朝読む）。公開してよい値だけ。
// データ data/meibo/kintai.json は pub（公開鍵）で暗号化されていて、encPriv（秘密鍵）を「勤怠の合言葉」で開けた人（社長・事務）だけが読める。
// 名簿の合言葉だけでは読めない。鍵を作り直すときは kaneko-roumu-data/tools/kintai/keygen.mjs。
export default {
  path: 'data/meibo/kintai.json',
  aad: 'kaneko-meibo-kintai/v1',
  pub: {"kty": "EC", "crv": "P-256", "x": "G9IbegWfs-rhiSjinrsprItNzmTHEZrW79eyW9R1bH4", "y": "8-aRbH-E1rsogYhvu0rqpTbizpmUehEtBJmCeiWpjlw"},
  encPriv: {"v": 1, "kdf": "PBKDF2-SHA256", "iter": 600000, "salt": "Ec168yI9fHceBoM0hMxFXw==", "iv": "EuCUtcY8bxz6E7Z/", "ct": "3tuG40kBNmPMAHPf0pcSEtSPwRfxJ2oR8B6JtLKrjQJTUKa9QdV/E3zyxh7aJAtwhD2gk+Kdd/EPQt88ehsp+NC89dwmvkCkOVDryvYYx+asHIyfSmJg55UvZS5egXpFWbv4twl8YQn/mKL+WfDGna/ym+JueGfO19SR86n9rLaZ4mo32j6LOVhiqq9H7ubEuJnETqOO0gp5bbck4o8DEMy4VoB3lLPNoh/akOYz/kiCmnwDMg8rJjcOXtXsqfICRPLHRKpLalA="},
};
