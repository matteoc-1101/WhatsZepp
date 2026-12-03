import { defaultReplies, replyKeys } from '../shared/preferences.js'

const tokenKey = 'whatszepp.companion.token'
const editorKey = 'whatszepp.settings.token-editor'
const cardStyle = { padding: '16px', marginBottom: '16px', borderRadius: '12px', border: '1px solid #767676' }
const tokenButtonStyle = {
  width: '100%', minHeight: '56px', fontSize: '18px', fontWeight: 'bold',
  background: '#126744', color: '#ffffff', borderRadius: '12px',
}

AppSettingsPage({
  build({ settingsStorage }) {
    const configured = /^[A-Za-z0-9_-]{43}$/.test(settingsStorage.getItem(tokenKey) || '')
    const editingToken = settingsStorage.getItem(editorKey) === 'open'
    const paragraph = label => Text({ style: { fontSize: '14px', lineHeight: '21px', marginBottom: '10px' } }, [label])
    const card = (title, items) => View({ style: cardStyle }, [
      Text({ style: { fontWeight: 'bold', fontSize: '18px', marginBottom: '8px' } }, [title]),
      ...items,
    ])

    return Section({}, [
      card('Connection', [
        paragraph(configured ? 'Token saved' : 'Set up the Android companion to connect your watch.'),
        Button({
          label: configured ? 'Change API token' : 'Enter API token',
          style: tokenButtonStyle,
          onClick: () => {
            settingsStorage.setItem(editorKey, editingToken ? 'closed' : 'open')
          },
        }),
        ...(editingToken ? [
          paragraph('Open WhatsZepp Companion on Android and tap Copy local API token. Paste it below.'),
          TextInput({
            label: 'Local API token',
            placeholder: 'Paste the 43-character token',
            onChange: value => {
              const token = value.trim()
              if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return
              settingsStorage.setItem(tokenKey, token)
              settingsStorage.removeItem(editorKey)
            },
          }),
        ] : []),
        paragraph('In the companion, tap Resume session. Then open WhatsZepp on your Bip 6 with Bluetooth enabled.'),
        ...(configured ? [Button({
          label: 'Remove token',
          onClick: () => settingsStorage.removeItem(tokenKey),
        })] : []),
      ]),
      card('Quick replies', [
        paragraph('These appear in the Attach menu on your watch. Leave a field blank to use the default reply in your watch language.'),
        ...replyKeys.map((key, index) => TextInput({
          label: 'Reply ' + (index + 1),
          value: settingsStorage.getItem(key) || '',
          placeholder: defaultReplies.en[index],
          onChange: value => settingsStorage.setItem(key, value.slice(0, 100)),
        })),
        Button({ label: 'Reset replies', onClick: () => replyKeys.forEach(key => settingsStorage.removeItem(key)) }),
      ]),
      card('Permissions', [
        paragraph('For photos and contact names, grant Gallery or Contacts access in the Android companion.'),
        paragraph('For voice messages, allow the microphone on your Bip 6 if prompted.'),
      ]),
    ])
  },
})
