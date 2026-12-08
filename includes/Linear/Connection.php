<?php
/**
 * One user's saved Linear connection: a personal API key and the name of
 * the workspace it belongs to. Synced collections of Linear issues sync with
 * the connection of whoever created them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Linear;

defined( 'ABSPATH' ) || exit;

use Cortext\Connections\UserToken;

final class Connection extends UserToken {

	public const META_KEY = 'cortext_linear_connection';

	public function __construct( int $user_id ) {
		parent::__construct( $user_id, self::META_KEY, 'organization' );
	}
}
