import { readFileSync } from 'node:fs'

const usernames = JSON.parse(readFileSync('./usernames.json', 'utf8'))
const token = process.env.SLACK_USER_TOKEN
const dmChannel = process.env.SLACKSCAN_DM_CHANNEL || 'D0D05ENV7K5'

if (!token) throw new Error('Set SLACK_USER_TOKEN in /opt/vault/vault.env')

for (const raw of usernames) {
  const handle = raw.startsWith('@') ? raw : `@${raw}`
  const res = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ channel: dmChannel, text: `/scan ${handle}` })
  })
  const data = await res.json()
  console.log(handle, data.ok ? 'sent' : data.error)
  await new Promise(r => setTimeout(r, 2500))
}
