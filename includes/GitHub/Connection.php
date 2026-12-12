<?php
/**
 * One user's saved GitHub connection: a personal access token and the
 * login it belongs to. Synced collections of GitHub issues sync with the
 * connection of whoever created them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\GitHub;

defined( 'ABSPATH' ) || exit;

use Cortext\Connections\UserToken;

final class Connection extends UserToken {

	public const META_KEY = 'cortext_github_connection';

	public function __construct( int $user_id ) {
		parent::__construct( $user_id, self::META_KEY, 'login' );
	}
}
