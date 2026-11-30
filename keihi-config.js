// 経費精算（補助）：公開してよい設定だけ。鍵（GitHub トークン）はパトロール履歴と同じもの（パトロールの合言葉で暗号化したものだけ）。
// 経費のデータは非公開リポジトリ kaneko-roumu-data の data/keihi/ に、同じ合言葉で暗号化して置く（公開リポジトリには金額は入らない）
import P from './patrol-config.js';
export default { owner: P.owner, repo: P.repo, branch: P.branch, dir: 'data/keihi', encToken: P.encToken };
