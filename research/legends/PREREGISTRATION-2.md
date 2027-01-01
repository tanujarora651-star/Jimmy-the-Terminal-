# Fewer trades that win more often: written before any result

The owner wants few trades, big winners and more wins than losses, on BTC. Two changes to the two Turtle systems, four variants:

- **trend**: enter only on the side of the 200-day average of closes (known the day before).
- **trend+half**: the same, and half is closed at +1R; from the next day the stop of the rest is the entry price, or the channel exit if that is closer. If one day touches both, the worse order counts.

Data, costs and marks are those of PREREGISTRATION.md (BTC only), with Holm for these 4 on top of the 7 before (11 in all). "Wins most of the time" means more than 50% of trades above zero after costs, and is a separate question from passing.

The main strategy of the app will be the passing one, of these and the three before, with the highest lower end of the 95% range on the main series. If a variant wins more than half and passes, it is shown beside it. The same prices are used for a second round, so this is weaker evidence than the first.
