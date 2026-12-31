<?php
/**
 * Splits a large trash, restore or delete across several requests.
 *
 * Moving a collection's rows takes about 20 ms each, so one with thousands
 * would outlast what a server gives a request. Each request moves what fits
 * in `SECONDS` and answers with an error whose code is `CODE`; sending the
 * same request again goes on from there.
 *
 * What's inside goes first and the document asked for goes last. Until then
 * it's where it was, so a cut leaves something that can be asked for again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class CascadeBatch {

	/** Error code that means "the same request again, please". */
	public const CODE = 'cortext_more_to_move';

	/** How long a request may take. The desktop app's server does one at a time. */
	private const SECONDS = 4.0;

	/**
	 * When to stop, or null outside a batch.
	 *
	 * @var float|null
	 */
	private static ?float $until = null;

	/**
	 * Documents moved so far.
	 *
	 * @var int[]
	 */
	private static array $moved = array();

	/**
	 * Whether something was left for the next request.
	 *
	 * @var bool
	 */
	private static bool $is_cut = false;

	/**
	 * Whether the batch trashes or restores, so what's inside goes first.
	 *
	 * @var bool
	 */
	private static bool $is_moving = false;

	/**
	 * Starts a batch.
	 *
	 * @param bool $is_moving Whether it trashes or restores. When it deletes,
	 *                        what goes to the trash on the way goes whole.
	 */
	public static function start( bool $is_moving = false ): void {
		/**
		 * Filters how long a request may spend moving documents to or from
		 * the trash, in seconds.
		 *
		 * @param float $seconds Seconds.
		 */
		self::$until     = microtime( true ) + (float) apply_filters( 'cortext_cascade_seconds', self::SECONDS );
		self::$moved     = array();
		self::$is_cut    = false;
		self::$is_moving = $is_moving;
	}

	/** Whether a batch is running. */
	public static function is_running(): bool {
		return null !== self::$until;
	}

	/** Whether a batch that trashes or restores is running. */
	public static function is_moving(): bool {
		return self::is_running() && self::$is_moving;
	}

	/**
	 * Notes a document that has moved.
	 *
	 * @param int $post_id Document ID.
	 */
	public static function moved( int $post_id ): void {
		if ( self::is_running() ) {
			self::$moved[] = $post_id;
		}
	}

	/**
	 * Whether to stop before moving another document. Every request moves at
	 * least one, or it would never end.
	 */
	public static function is_over(): bool {
		if ( self::is_running() && array() !== self::$moved && microtime( true ) >= self::$until ) {
			self::$is_cut = true;
		}
		return self::is_cut();
	}

	/** Whether something was left for the next request. */
	public static function is_cut(): bool {
		return self::is_running() && self::$is_cut;
	}

	/**
	 * Ends the batch.
	 *
	 * @return WP_Error|null What to answer when something was left. Its data
	 *                       has the documents `moved`.
	 */
	public static function finish(): ?WP_Error {
		$is_cut      = self::is_cut();
		self::$until = null;
		if ( ! $is_cut ) {
			return null;
		}
		return new WP_Error(
			self::CODE,
			__( 'There are too many documents to move at once. Send the same request again to go on.', 'cortext' ),
			array(
				'status' => 503,
				'moved'  => self::$moved,
			)
		);
	}
}
