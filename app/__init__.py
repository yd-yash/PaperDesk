
import os

from flask import Flask

from app.database import close_db, init_db


def create_app():

    app = Flask(__name__)

    # Application configuration
    app.config["DATABASE"] = os.path.join(
        app.instance_path,
        "paperdesk.db"
    )

    # Ensure the instance directory exists.
    os.makedirs(app.instance_path, exist_ok=True)

    # Register application routes.
    from app.routes import main
    app.register_blueprint(main)

    # Close database connection after each request.
    app.teardown_appcontext(close_db)

    # Initialize database.
    with app.app_context():
        init_db()

    return app
