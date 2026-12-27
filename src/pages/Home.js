import React from 'react';
import { useNavigate } from 'react-router-dom';
import './Home.css';

const BUTTONS = [
  { label: 'Setup Analysis', route: '/setup' },
  { label: 'Record Trade', route: '/record-trade' },
  { label: 'Overview', route: '/overview' },
  { label: 'Trades Data', route: '/trades-data' },
  { label: 'Final Analysis', route: '/final-analysis' },
  { label: 'Performance', route: '/performance' },
  { label: 'Calendar', route: '/performance-calendar' },
  { label: 'Setup Statistics', route: '/setup-stats' },
  { label: 'Compound Calculator', route: '/compound-calculator' },
];

const Home = () => {
  const navigate = useNavigate();

  const handleButtonClick = (button) => {
    navigate(button.route);
  };

  return (
    <div className="home-container">
      <h2>Welcome to BIRDSTRIKEFX JOURNAL</h2>
      <div className="home-buttons">
        {BUTTONS.map((button) => (
          <button
            key={button.route}
            className="home-btn"
            onClick={() => handleButtonClick(button)}
          >
            {button.label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default Home;