// SPDX-License-Identifier: MIT
import { Article } from '@/components/Article';

export const metadata = { title: 'Privacy' };

export default function Privacy() {
  return <Article
    en={{ title: 'Privacy', sections: [
      ['What we store', 'Rovelend has no user database and no analytics. Your browser stores the language you choose and which wallet you connected and a list of your recent transactions here. The second key stays in memory while you sign and is saved only in the file you download.'],
      ['Who sees your requests', 'The page loads from Vercel and reads the chain through a public X Layer RPC. Both can see your IP address; the RPC also sees the wallet address being looked up.'],
      ['The chain is public', 'Transactions and positions are visible to everyone and cannot be deleted.'],
    ] }}
    zh={{ title: '隐私', sections: [
      ['我们存储的内容', 'Rovelend 没有用户数据库,也没有分析工具。浏览器仅保存您选择的语言和已连接的钱包类型以及您最近在此完成的交易列表。第二把密钥仅在签名时存在于内存中,且只保存在您下载的文件里。'],
      ['谁能看到您的请求', '页面由 Vercel 提供,并通过公共 X Layer RPC 读取链上数据。两者都能看到您的 IP 地址;RPC 还能看到所查询的钱包地址。'],
      ['链上数据公开', '交易和仓位对所有人可见,且无法删除。'],
    ] }}
  />;
}
