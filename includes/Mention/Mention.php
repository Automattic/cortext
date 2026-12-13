<?php
/**
 * Markup shared by Cortext inline mentions.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Mention;

defined( 'ABSPATH' ) || exit;

/**
 * Document mentions are saved as anchors with the target document id in a data
 * attribute. The public renderer and backlink index both parse that shape, so
 * keep the attribute name and id regex together.
 *
 * Person mentions are spans with the user id in their own attribute, so the
 * backlink index never mistakes a user id for a document id.
 */
final class Mention {

	public const ATTRIBUTE = 'data-crtxt-mention';

	// Matches a mention anchor's quoted target id; capture group 2 is the id.
	public const ID_PATTERN = '/' . self::ATTRIBUTE . '=(["\'])(\d+)\1/';

	// A mention of a page outside Cortext: a plain link with the site's icon
	// in a data attribute. Never a backlink.
	public const LINK_CLASS = 'cortext-link-mention';

	public const LINK_ICON_ATTRIBUTE = 'data-crtxt-link-icon';

	public const PERSON_ATTRIBUTE = 'data-crtxt-user';

	public const PERSON_CLASS = 'cortext-person-mention';

	// Matches a person mention's quoted user id; capture group 2 is the id.
	public const USER_ID_PATTERN = '/' . self::PERSON_ATTRIBUTE . '=(["\'])(\d+)\1/';
}
