import test from 'node:test'
import assert from 'node:assert/strict'
import {parseSlackScan, extractSlackText} from './server.mjs'

test('parses Rituparna SlackScan thread reply format', () => {
  const sample = `User found!Looking up @Rituparna.M

Slack ID: U0BDX0TL31N
Display Name: Rituparna.M
Real Name: Rituparna Mazumder
Username: basontibairagi75
Email: basontibairagi75@gmail.com
Joined: Jun 25, 2026 (6 months ago)
HCA Status: verified_eligible
Hackatime Trust: Unscored
NDA Status: Not signedSeen in (34):
Note: They may have left some channels
#community, #hardware, #lounge, #neighbourhood, #announcements, #ship`
  const p = parseSlackScan(sample, '1766754420.000100')
  assert.equal(p.id, 'U0BDX0TL31N')
  assert.equal(p.name, 'Rituparna Mazumder')
  assert.equal(p.handle, 'Rituparna.M')
  assert.equal(p.username, 'basontibairagi75')
  assert.equal(p.email, 'basontibairagi75@gmail.com')
  assert.equal(p.joined, 'Jun 25, 2026 (6 months ago)')
  assert.equal(p.hca, 'verified_eligible')
  assert.equal(p.trust, 'Unscored')
  assert.ok(p.channels.includes('#community'))
  assert.ok(p.channels.includes('#ship'))
})

test('parses itzdeep2 SlackScan DM format with emoji slug', () => {
  const sample = `User found!Looking up @itzdeep2
Slack ID: U0A2SSMH456
Display Name: itzdeep2
Real Name: Dhritideep Pathak
Username: madhupathak316
Email: madhupathak316@gmail.com
HCA Status: verified_eligible
Hackatime Trust: :green: Banned
NDA Status: SignedSeen in (97):
Note: They may have left some channels
#blueprint, #hq, #terra`
  const p = parseSlackScan(sample, '1766754420.000100')
  assert.equal(p.id, 'U0A2SSMH456')
  assert.equal(p.trust, 'Banned')
  assert.equal(p.nda, 'Signed')
  assert.ok(p.channels.includes('#terra'))
})

test('extractSlackText reads Block Kit sections and fields', () => {
  const msg = {
    text: 'User found!',
    blocks: [
      { text: { text: 'Slack ID: `U0A2SSMH456`' } },
      { fields: [{ text: '*HCA Status:* verified_eligible' }, { text: '*NDA Status:* Signed' }] }
    ]
  }
  const out = extractSlackText(msg)
  assert.match(out, /U0A2SSMH456/)
  assert.match(out, /verified_eligible/)
  assert.match(out, /Signed/)
})
