import common from '#messages/en/common.json'
import crew from '#messages/en/crew.json'
import errors from '#messages/en/errors.json'
import events from '#messages/en/events.json'
import gear from '#messages/en/gear.json'
import google from '#messages/en/google.json'
import inventory from '#messages/en/inventory.json'
import me from '#messages/en/me.json'
import people from '#messages/en/people.json'
import send from '#messages/en/send.json'
import teams from '#messages/en/teams.json'

/** All interface text. One file per area; `send` holds the texts of emails, push and SMS. */
export const messages = { common, crew, errors, events, gear, google, inventory, me, people, send, teams }
export type Messages = typeof messages
