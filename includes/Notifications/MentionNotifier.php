<?php
/**
 * Tells people when someone mentions them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notifications;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\Mention;
use Cortext\Mention\People;
use Cortext\PostType\Document;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_User;

/**
 * Only saves through the documents REST route notify: the editor's, and an
 * agent's through the abilities, which act for the person using them.
 * Imports, duplicates and seeds write their content directly, and would
 * otherwise notify everyone they mention at once.
 *
 * The editor saves the same content many times while someone types, so a
 * mention notifies only on the save that adds it: the content about to be
 * saved is compared with the content already stored.
 */
final class MentionNotifier {

	/**
	 * People each pending save adds, by request. A new document has no id
	 * until it's saved, so the request is what ties the two hooks together.
	 *
	 * @var \WeakMap<WP_REST_Request,int[]>
	 */
	private \WeakMap $pending;

	private Notifications $notifications;

	public function __construct( ?Notifications $notifications = null ) {
		$this->notifications = $notifications ?? new Notifications();
		$this->pending       = new \WeakMap();
	}

	public function register(): void {
		// After the write guards, so a rejected save never gets this far.
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this, 'collect' ), 20, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this, 'notify' ), 10, 2 );
	}

	/**
	 * Remembers who the incoming content mentions that the stored one doesn't.
	 *
	 * @param \stdClass|WP_Error $prepared_post Post about to be saved.
	 * @param WP_REST_Request    $request       Request.
	 * @return \stdClass|WP_Error
	 */
	public function collect( $prepared_post, WP_REST_Request $request ) {
		if ( $prepared_post instanceof WP_Error || ! isset( $prepared_post->post_content ) ) {
			return $prepared_post;
		}

		$post_id = (int) ( $prepared_post->ID ?? 0 );
		$stored  = $post_id > 0 ? get_post( $post_id ) : null;
		$before  = $stored instanceof WP_Post ? self::mentioned( $stored->post_content ) : array();
		$added   = array_values( array_diff( self::mentioned( (string) $prepared_post->post_content ), $before ) );

		if ( $added ) {
			$this->pending[ $request ] = $added;
		}
		return $prepared_post;
	}

	public function notify( WP_Post $post, WP_REST_Request $request ): void {
		$added = $this->pending[ $request ] ?? array();
		unset( $this->pending[ $request ] );

		$actor_id = get_current_user_id();
		foreach ( $added as $user_id ) {
			if ( $user_id === $actor_id ) {
				continue;
			}
			$user = get_userdata( $user_id );
			if ( ! $user instanceof WP_User || ! People::can_open( $user, $post->ID ) ) {
				continue;
			}
			// One unread notice per document is enough when someone is
			// mentioned, removed and mentioned again.
			if ( $this->notifications->has_unread( $user_id, Notifications::TYPE_MENTION, $post->ID ) ) {
				continue;
			}
			$this->notifications->add( $user_id, Notifications::TYPE_MENTION, $post->ID, $actor_id );
		}
	}

	/**
	 * User ids a document's content mentions.
	 *
	 * @param string $content Post content.
	 * @return int[]
	 */
	private static function mentioned( string $content ): array {
		if ( ! preg_match_all( Mention::USER_ID_PATTERN, $content, $matches ) ) {
			return array();
		}
		return array_values( array_unique( array_map( 'intval', $matches[2] ) ) );
	}
}
