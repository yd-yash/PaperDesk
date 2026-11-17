
from flask import Blueprint, render_template

main = Blueprint("main", __name__)


@main.route("/")
def index():
    """
    Render the PaperDesk homepage.
    """

    return render_template("index.html")
