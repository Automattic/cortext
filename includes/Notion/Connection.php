<?php
/**
 * One user's saved Notion connection.
 *
 * The token never leaves the server (see `UserToken`); responses report
 * whether the user is connected and to which workspace.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Connections\UserToken;

final class Connection extends UserToken {

	public const META_KEY = 'cortext_notion_connection';

	public function __construct( int $user_id ) {
		parent::__construct( $user_id, self::META_KEY, 'workspace_name' );
	}
}
